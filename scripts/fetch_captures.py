"""Captures d'écran officielles des jeux Steam, pour la fiche ouverte dans Dig : data/captures_steam/{n,a}/<tranche>.json.
Seule la version d'essai (/v2/) les lit, une tranche à la fois, à l'ouverture d'une fiche : l'appli actuelle ne télécharge rien de plus.
Source : IStoreBrowseService/GetItems, `include_screenshots`, par 100, sans clé. On garde des noms de fichiers, jamais les images.
  tranche = (appid // 10) % 256 en deux chiffres hexadécimaux : une soixantaine de jeux, quelques Ko.
  {appid: "<nom> <nom>…"} ; "<nom>" = 40 chiffres hexadécimaux -> steam/apps/<appid>/ss_<nom>.jpg, sinon chemin après steam/apps/<appid>/ ; "" = lu, aucune capture.
SEULEMENT les captures que Steam marque tout public, pour TOUS les jeux, 18+ compris (décision du 30/12/2026) : la règle absolue sur les
personnages mineurs lit des textes et ne voit pas les images. Ne jamais compléter par les autres, même si un jeu n'en a pas assez.
Deux mondes, deux dossiers : n = jeux normaux, a = jeux 18+, sans aucun jeu écarté ou évoquant des personnages mineurs (`evoque_mineurs`, rejouée à chaque passage)."""
import datetime as dt
import json
import re
import sys

import fetch_affiches as fa
import fetch_steam as fs

DOSSIER, TRANCHES, PAR_JEU = "captures_steam", 256, 5
TOUR = 60              # les captures changent rarement : chaque jeu est relu tous les 60 jours
APPELS, MINUTES = 200, 6
DEMANDE = {"include_screenshots": True}
TOUT_PUBLIC = "all_ages_screenshots"      # la seule liste lue
PROPRE = re.compile(r"^[\w./-]+\.(jpg|jpeg|png|webp)$", re.I)


def tranche(appid):
    return f"{appid // 10 % TRANCHES:02x}"


def nom(appid, f):
    """Nom court d'une capture, ou None si ce n'est pas un fichier de ce jeu."""
    c = str(f or "").split("?")[0].strip("/")
    debut = f"steam/apps/{appid}/"
    if c.startswith("steam/apps/") and not c.startswith(debut):
        return None
    c = c.removeprefix(debut)
    if not PROPRE.match(c) or ".." in c:
        return None
    m = re.fullmatch(r"ss_([0-9a-f]{40})\.jpg", c)
    return m[1] if m else c


def choisir(it):
    """Cinq captures au plus, dans l'ordre de la page Steam. Une liste inconnue n'est jamais prise pour « tout public »."""
    l = ((it or {}).get("screenshots") or {}).get(TOUT_PUBLIC) or []
    out = []
    for x in sorted((x for x in l if isinstance(x, dict)), key=lambda x: x.get("ordinal") or 0):
        n = nom(it.get("appid") or it.get("id"), x.get("filename"))
        if n and n not in out:
            out.append(n)
    return " ".join(out[:PAR_JEU])


def mondes():
    """(jeux normaux, jeux 18+), sans aucun jeu écarté. Un jeu présent dans un seul fichier comme 18+ est 18+ partout."""
    ad = fs.load("adultes_games.json", {"games": []})
    explicites = set(fs.load("taxo.json", {}).get("adulte", {}).get("tags") or ["hentai", "nsfw"])
    textes = dict(fs.load("adultes_descriptions.json", {}).get("textes") or [])
    adultes, non = set(), set(ad.get("ecartes") or [])
    for f in fa.FICHIERS:
        d = fs.load(f, {"games": []})
        for g in d["games"]:
            if not g.get("appid"):
                continue
            tags = [(d.get("tags") or {}).get(str(t), "") if isinstance(t, int) else t for t in g.get("tags") or []]
            if f == "adultes_games.json" or g.get("adulte") or explicites & set(tags[:8]):
                adultes.add(g["appid"])
                if fs.evoque_mineurs(tags, f"{g.get('title') or ''} {g.get('r') or ''} {textes.get(g['appid']) or ''}"):
                    non.add(g["appid"])
    return fa.appids() - adultes - non, adultes - non


def lire(monde):
    out = {}
    for p in (fs.DATA / DOSSIER / monde).glob("*.json"):
        out.update({int(k): v for k, v in json.loads(p.read_text(encoding="utf-8")).items()})
    return out


def ecrire(monde, jeux):
    """Seules les tranches modifiées sont réécrites : le dépôt ne grossit pas chaque jour. Rend le nombre de fichiers touchés."""
    dossier, par, n = fs.DATA / DOSSIER / monde, {f"{i:02x}": {} for i in range(TRANCHES)}, 0
    dossier.mkdir(parents=True, exist_ok=True)
    for i in sorted(jeux):
        par[tranche(i)][str(i)] = jeux[i]
    for t, l in par.items():
        p, texte = dossier / f"{t}.json", json.dumps(l, separators=(",", ":")) + "\n"
        if not p.exists() or p.read_text(encoding="utf-8") != texte:
            p.write_text(texte, encoding="utf-8")
            n += 1
    return n


def update(jour=None):
    jour = jour or fs.TODAY
    normaux, adultes = mondes()
    # un jeu retiré, écarté ou passé de l'autre côté disparaît d'abord, avant toute question à Steam
    N, A = {i: v for i, v in lire("n").items() if i in normaux}, {i: v for i, v in lire("a").items() if i in adultes}
    ids, connus = normaux | adultes, N.keys() | A.keys()
    neufs = sorted(ids - connus)
    vieux = sorted(i for i in connus if i % TOUR == jour.toordinal() % TOUR)
    todo, lus, appels, pannes, inconnu = fs.limited(neufs + vieux)[:APPELS * 100], 0, 0, 0, 0
    for k in range(0, len(todo), 100):
        if fs.elapsed_min() > MINUTES or pannes > 3:
            break
        p = {"ids": [{"appid": i} for i in todo[k:k + 100]], "context": {"language": "english", "country_code": "US", "steam_realm": 1}, "data_request": DEMANDE}
        d = fs.get("https://api.steampowered.com/IStoreBrowseService/GetItems/v1/", {"input_json": json.dumps(p)})
        items = ((d or {}).get("response") or {}).get("store_items") or []
        appels, pannes = appels + 1, pannes + (not items)
        fs.source("captures", bool(items))
        if items and not any(it.get("screenshots") for it in items):
            inconnu += 1                                     # Steam a changé sa réponse : on ne note pas « aucune capture » pour 100 jeux
            continue
        for it in items:
            i = it.get("appid") or it.get("id")
            if it.get("success") == 1 and i in ids:
                lus += 1
                (A if i in adultes else N)[i] = choisir(it)
    n = 0 if fs.ARGS.dry_run else ecrire("n", N) + ecrire("a", A)
    plein = lambda d: sum(bool(v) for v in d.values())
    print(f"Captures : {plein(N)} jeux normaux sur {len(normaux)}, {plein(A)} jeux 18+ sur {len(adultes)} ; {lus} lus en {appels} appels, {pannes} en panne, {inconnu} sans liste ; {n} fichiers modifiés")
    return N, A


if __name__ == "__main__":
    fs.ARGS.dry_run = "--dry-run" in sys.argv
    update()
