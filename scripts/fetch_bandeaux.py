"""Bandeaux larges des jeux Steam, pour le haut de la fiche sur ordinateur : data/bandeaux_steam/<tranche>.json.
Image « library_hero » : 1920 x 620, très large, sans texte (règle de Steam), alors que la bannière de la boutique porte le titre du jeu.
Seule la version d'essai (/v2/) les lit, une tranche à la fois, à l'ouverture d'une fiche : l'appli actuelle ne télécharge rien de plus.
Source : IStoreBrowseService/GetItems, `assets.library_hero`, par 100, sans clé. On garde des adresses courtes, jamais les images.
  tranche = la même que les captures. {appid: "<code>" | "<code>/<fichier>" | "=" | "=<fichier>" | ""}
  adresse = RACINE + "steam/apps/<appid>/" + chemin ; "<code>" seul = "<code>/library_hero.jpg", "=" sans dossier, "" = lu, aucun bandeau.
  `library_hero` est déjà la petite taille ; la grande (`library_hero_2x`, 3840 x 1240) n'est pas gardée.
JAMAIS pour un jeu 18+ : Steam ne dit pas si cette image est tout public, et notre règle absolue lit des textes, pas des images. Leur liste n'est même pas demandée."""
import datetime as dt
import json
import re
import sys

import fetch_captures as fc
import fetch_steam as fs

DOSSIER, NOM = "bandeaux_steam", "library_hero.jpg"
TOUR = 60              # un bandeau change rarement : chaque jeu est relu tous les 60 jours
APPELS, MINUTES = 200, 6
DEMANDE = {"include_assets": True}
PROPRE = re.compile(r"^[\w./-]+\.(jpg|jpeg|png|webp)$", re.I)


def chemin(it):
    """Chemin court du bandeau, "" si le jeu n'en a pas."""
    c = str(((it or {}).get("assets") or {}).get("library_hero") or "").split("?")[0].strip("/")
    if not PROPRE.match(c) or ".." in c:
        return ""
    d, _, f = c.rpartition("/")
    return (d or "=") if f == NOM else c if d else "=" + c


def lire():
    out = {}
    for p in (fs.DATA / DOSSIER).glob("*.json"):
        out.update({int(k): v for k, v in json.loads(p.read_text(encoding="utf-8")).items()})
    return out


def ecrire(jeux):
    """Seules les tranches modifiées sont réécrites. Rend le nombre de fichiers touchés."""
    dossier, par, n = fs.DATA / DOSSIER, {f"{i:02x}": {} for i in range(fc.TRANCHES)}, 0
    dossier.mkdir(parents=True, exist_ok=True)
    for i in sorted(jeux):
        par[fc.tranche(i)][str(i)] = jeux[i]
    for t, l in par.items():
        p, texte = dossier / f"{t}.json", json.dumps(l, separators=(",", ":")) + "\n"
        if not p.exists() or p.read_text(encoding="utf-8") != texte:
            p.write_text(texte, encoding="utf-8")
            n += 1
    return n


def update(jour=None):
    jour = jour or fs.TODAY
    ids = fc.mondes()[0]                                      # jeux normaux seulement
    B = {i: v for i, v in lire().items() if i in ids}         # un jeu passé côté 18+, écarté ou retiré s'en va d'abord
    todo = fs.limited(sorted(ids - B.keys()) + sorted(i for i in B if i % TOUR == jour.toordinal() % TOUR))[:APPELS * 100]
    lus = appels = pannes = inconnu = 0
    for k in range(0, len(todo), 100):
        if fs.elapsed_min() > MINUTES or pannes > 3:
            break
        p = {"ids": [{"appid": i} for i in todo[k:k + 100]], "context": {"language": "english", "country_code": "US", "steam_realm": 1}, "data_request": DEMANDE}
        d = fs.get("https://api.steampowered.com/IStoreBrowseService/GetItems/v1/", {"input_json": json.dumps(p)})
        items = ((d or {}).get("response") or {}).get("store_items") or []
        appels, pannes = appels + 1, pannes + (not items)
        fs.source("bandeaux", bool(items))
        if items and not any(chemin(it) for it in items):
            inconnu += 1                                      # aucun de tout le lot : le champ a peut-être changé de nom, on garde ce qu'on sait et on redemandera
            continue
        for it in items:
            i = it.get("appid") or it.get("id")
            if it.get("success") == 1 and i in ids and it.get("assets"):
                lus += 1
                B[i] = chemin(it)
    n = 0 if fs.ARGS.dry_run else ecrire(B)
    print(f"Bandeaux : {sum(map(bool, B.values()))} jeux normaux sur {len(ids)} ; {lus} lus en {appels} appels, {pannes} en panne, {inconnu} sans le champ ; {n} fichiers modifiés")
    return B


if __name__ == "__main__":
    fs.ARGS.dry_run = "--dry-run" in sys.argv
    update()
