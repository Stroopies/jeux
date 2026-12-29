"""Affiches verticales (2:3) des jeux Steam, dans un fichier à part : data/affiches.json.
À part, et non dans catalogue_games.json, pour que l'appli actuelle ne télécharge pas ce poids et ne change pas : seule la version d'essai (/v2/) lit ce fichier.
Source : IStoreBrowseService/GetItems, champ `assets.library_capsule` (déjà demandé par GETITEMS pour l'image couchée), par 100, sans clé.
{"jour": …, "a": {appid: "<code>" | "<code>/<fichier>" | "=<fichier>"}, "sans": [appid…]}
  adresse = RACINE + "steam/apps/<appid>/" + chemin, où "<code>" seul veut dire "<code>/library_600x900.jpg", et "=" sans dossier.
  `sans` = pas d'affiche, ou affiche générique (portrait.png) : la page montre la bannière couchée."""
import datetime as dt
import json
import re
import sys

import fetch_steam as fs

NOM = "library_600x900.jpg"
GENERIQUES = re.compile(r"(^|/)portrait\.(png|jpe?g)$", re.I)
TOUR = 30              # une affiche change rarement : chaque jeu est relu tous les 30 jours
APPELS = 200           # 100 jeux par appel, 1,5 s entre deux : 5 minutes environ
MINUTES = 6            # Steam lent : on enregistre ce qui est lu, la suite au passage suivant (l'étape est coupée à 8)
DEMANDE = {"include_assets": True}
FICHIERS = ("catalogue_games.json", "adultes_games.json", "steam_games.json", "avenir_games.json")


def chemin(it):
    """Chemin court de l'affiche, ou None si le jeu n'en a pas de vraie."""
    c = ((it or {}).get("assets") or {}).get("library_capsule") or ""
    c = c.split("?")[0].strip("/")
    if not c or GENERIQUES.search(c):
        return None
    d, _, f = c.rpartition("/")
    if f == NOM:
        return d or "="
    return c if d else "=" + c


def appids():
    ids = {g["appid"] for n in FICHIERS for g in fs.load(n, {"games": []})["games"] if g.get("appid")}
    ids |= {l["appid"] for l in fs.load("sheet_steam.json", {}).values() if l.get("appid") and l.get("confidence") in ("sur", "manuel")}
    return ids


def update(jour=None):
    jour = jour or fs.TODAY
    ancien = fs.load("affiches.json", {})
    a, sans = {int(k): v for k, v in (ancien.get("a") or {}).items()}, set(ancien.get("sans") or [])
    ids = appids()
    neufs = sorted(ids - a.keys() - sans)
    vieux = sorted(i for i in ids - set(neufs) if i % TOUR == jour.toordinal() % TOUR)
    todo, lus = fs.limited(neufs + vieux)[:APPELS * 100], 0
    for k in range(0, len(todo), 100):
        if fs.elapsed_min() > MINUTES:
            break
        p = {"ids": [{"appid": i} for i in todo[k:k + 100]], "context": {"language": "english", "country_code": "US", "steam_realm": 1}, "data_request": DEMANDE}
        d = fs.get("https://api.steampowered.com/IStoreBrowseService/GetItems/v1/", {"input_json": json.dumps(p)})
        items = ((d or {}).get("response") or {}).get("store_items") or []
        fs.source("affiches", bool(items))
        for it in items:
            i = it.get("appid") or it.get("id")
            if it.get("success") != 1 or i not in ids:      # jeu retiré ou réponse incomplète : on garde ce qu'on sait
                continue
            lus += 1
            c = chemin(it)
            a.pop(i, None), sans.discard(i)
            if c:
                a[i] = c
            else:
                sans.add(i)
    if todo and not lus:
        print("Affiches : aucune réponse, l'ancien fichier est gardé.")
        return None
    a, sans = {i: c for i, c in a.items() if i in ids}, sans & ids
    c = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":"))
    out = {"jour": jour.isoformat(), "a": {str(i): a[i] for i in sorted(a)}, "sans": sorted(sans)}
    if not fs.ARGS.dry_run:
        (fs.DATA / "affiches.json").write_text(c(out) + "\n", encoding="utf-8")
    print(f"Affiches : {len(a)} vraies, {len(sans)} sans, {len(ids) - len(a) - len(sans)} pas encore lues ({lus} lues)")
    return out


if __name__ == "__main__":
    fs.ARGS.dry_run = "--dry-run" in sys.argv
    update()
