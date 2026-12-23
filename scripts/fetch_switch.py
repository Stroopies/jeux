"""Robot des jeux Switch (et Switch 2) : ceux qui ne sont pas sur Steam, avec pochette, note Metacritic, genres et description.

Sources sans clé : Wikidata (liste des jeux par console, CC0) et Wikipédia en anglais (note Metacritic citée dans l'article,
genres, catégories, résumé ; CC BY-SA ; pochette affichée depuis Wikimedia, jamais copiée ici).
Écrit data/console_games.json : {games, images (jeux console du sheet), sur_switch (appid Steam aussi sortis sur Switch)}.

Les étiquettes imitent celles de Steam, pour que le score de goûts compare tout avec les mêmes mots (fonction etiquettes).
"""
import datetime as dt
import hashlib
import json
import re
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
WIKI, SPARQL = "https://en.wikipedia.org/w/api.php", "https://query.wikidata.org/sparql"
NOTE_MIN = 70
CONSOLES = ('VALUES ?n {"Nintendo Switch"@en "Nintendo Switch 2"@en} '
            '?b schema:name ?n ; schema:isPartOf <https://en.wikipedia.org/> ; schema:about ?p .')
S = requests.Session()
S.headers["User-Agent"] = "Dig/1.0 (https://github.com/Stroopies/jeux) python-requests/2"


def appel(url, data):
    r = None
    for essai in range(7):
        try:
            r = S.post(url, data=data, timeout=90)
        except requests.RequestException:
            time.sleep(10 * (essai + 1))
            continue
        if r.status_code == 200:
            d = r.json()
            if (d.get("error") or {}).get("code") != "maxlag":
                return d
        time.sleep(min(60, int(r.headers.get("Retry-After") or 0) or 10 * (essai + 1)))
    raise RuntimeError(f"{url.split('/')[2]} ne répond pas ({r.status_code if r is not None else 'réseau'})")


def sparql(q):
    return [{k: v["value"] for k, v in l.items()} for l in appel(SPARQL, {"query": q, "format": "json"})["results"]["bindings"]]


def wiki(titres, taille, **p):
    """Pages de l'API Wikipédia, par paquets, en suivant les « continue »."""
    out, renvois = {}, {}
    for k in range(0, len(titres), taille):
        suite = {}
        while suite is not None:
            d = appel(WIKI, {"action": "query", "format": "json", "formatversion": 2, "maxlag": 5, "redirects": 1, "titles": "|".join(titres[k:k + taille]), **p, **suite})
            for x in (d.get("query") or {}).get("redirects", []):   # l'article demandé renvoie vers un autre
                renvois[x["from"]] = x["to"]
            for page in (d.get("query") or {}).get("pages", []):
                o = out.setdefault(page["title"], {})
                for c, v in page.items():
                    if isinstance(v, list) and c in o:
                        o[c] = o[c] + v
                    else:
                        o[c] = v
            suite = d.get("continue")
    return {**out, **{a: out[b] for a, b in renvois.items() if b in out}}


def lister():
    """{article: {steam, date, genres, console}} de tous les jeux Switch et Switch 2 qui ont un article."""
    jeux = {}
    for l in sparql("SELECT ?s ?t ?n WHERE { " + CONSOLES + ''' ?s wdt:P400 ?p .
        ?a schema:about ?s ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?t . }'''):
        j = jeux.setdefault(l["s"].rsplit("/", 1)[1], {"article": l["t"], "consoles": [], "genres": [], "steam": None, "date": None})
        if l["n"] not in j["consoles"]:
            j["consoles"].append(l["n"])
    ids = list(jeux)
    for k in range(0, len(ids), 150):
        v = " ".join("wd:" + i for i in ids[k:k + 150])
        for l in sparql(f"SELECT ?s ?st WHERE {{ VALUES ?s {{{v}}} ?s wdt:P1733 ?st }}"):
            jeux[l["s"].rsplit("/", 1)[1]]["steam"] = int(l["st"]) if l["st"].isdigit() else None
        for l in sparql(f'SELECT ?s ?g WHERE {{ VALUES ?s {{{v}}} ?s wdt:P136 ?x . ?x rdfs:label ?g . FILTER(LANG(?g) IN ("en", "mul")) }}'):
            jeux[l["s"].rsplit("/", 1)[1]]["genres"].append(l["g"].lower())
        for l in sparql(f"SELECT ?s (MIN(?d) AS ?m) WHERE {{ VALUES ?s {{{v}}} ?s wdt:P577 ?d }} GROUP BY ?s"):
            jeux[l["s"].rsplit("/", 1)[1]]["date"] = l.get("m", "")[:10] or None
        try:   # date propre à la Switch : facultative, la requête est lourde pour Wikidata
            for l in sparql(f'''SELECT ?s (MIN(?d) AS ?m) WHERE {{ VALUES ?s {{{v}}} {CONSOLES}
                ?s p:P577 ?x . ?x ps:P577 ?d ; pq:P400 ?p }} GROUP BY ?s'''):
                jeux[l["s"].rsplit("/", 1)[1]]["date_switch"] = l.get("m", "")[:10] or None
        except RuntimeError as e:
            print("  date Switch absente pour un paquet :", e)
    return jeux


# ---------- lecture des articles ----------

def sans_refs(t):
    t = re.sub(r"<!--.*?-->", "", t, flags=re.S)
    t = re.sub(r"<ref\b[^>]*/>", "", t)   # référence vide : à retirer d'abord, sinon la règle suivante avale le texte jusqu'à la prochaine
    return re.sub(r"<ref\b.*?</ref>", "", t, flags=re.S)


def champ(t, nom):
    m = re.search(r"\n\s*\|\s*" + nom + r"\s*=(.*?)(?=\n\s*\||\n\s*\}\})", t, re.S | re.I)
    return m.group(1).strip() if m else ""


def note_critique(t):
    """Note Metacritic sur 100 citée par l'article, celle de la Switch si plusieurs consoles."""
    for nom in ("MC_NS", "MC_NS2", "MC", r"MC_\w+"):   # l'article donne une note par console, ou une seule ligne pour toutes
        v = re.sub(r"\{\{\s*abbr\s*\|([^|}]*)\|[^}]*\}\}", r"\1", champ(t, nom), flags=re.I)
        m = (re.search(r"(?:\bNS2?\b|Switch(?: 2)?)[^0-9\n]{0,25}(\d{2,3})\s*/\s*100", v) or re.search(r"(\d{2,3})\s*/\s*100", v)
             or re.match(r"(\d{2})\s*%?\s*$", v))
        if m:
            return int(m.group(1))
    return None


def texte(t):
    """Wikicode -> texte simple, assez bon pour y compter des mots."""
    for _ in range(4):
        t = re.sub(r"\{\{[^{}]*\}\}", " ", t)
    t = re.sub(r"\[\[(?:File|Image|Category):[^\]]*\]\]", " ", t, flags=re.I)
    t = re.sub(r"\[\[(?:[^|\]]*\|)?([^\]]*)\]\]", r"\1", t)
    return re.sub(r"\s+", " ", re.sub(r"'{2,}|<[^>]+>|\[https?:\S+|\]", " ", t))


def jeu_section(t):
    """Introduction et partie « Gameplay » : là où l'article décrit le jeu, sans l'histoire ni la réception."""
    intro = t.split("\n==", 1)[0]
    g = re.search(r"\n==\s*(?:Gameplay|Overview|Premise|Synopsis)[^=]*==\s*\n(.*?)(?=\n==[^=]|\Z)", t, re.S | re.I)
    return texte(intro) + " " + (texte(g.group(1)) if g else "")


# ---------- étiquettes « façon Steam » ----------
# (motif cherché, étiquettes) ; l'ordre des sources donne l'importance : genres, puis catégories, puis texte.
REGLES = [(re.compile(m), e.split(", ")) for m, e in [
    (r"tactical role|strategy role", "tactical rpg, strategy rpg, turn-based tactics, turn-based strategy, turn-based combat, rpg"),
    (r"action role|action rpg", "action rpg, rpg, action"),
    (r"role-playing|\brpg", "rpg"),
    (r"metroidvania", "metroidvania, exploration, platformer"),
    (r"action-adventure", "action-adventure, adventure, action"),
    (r"3d platform", "3d platformer, platformer, 3d"),
    (r"side-scrolling|2d platform", "2d platformer, side scroller, 2d"),
    (r"puzzle.platform", "puzzle platformer, puzzle, platformer"),
    (r"platform(er|\b(?!s? *game engine))", "platformer"),
    (r"visual novel", "visual novel, story rich, interactive fiction, anime"),
    (r"otome", "otome, dating sim, romance, visual novel, female protagonist"),
    (r"dating sim|romance video", "dating sim, romance"),
    (r"adventure", "adventure"),
    (r"detective|mystery", "detective, mystery, investigation"),
    (r"puzzle", "puzzle"), (r"tile-matching|falling block", "match 3, puzzle, arcade"),
    (r"real-time strategy", "rts, strategy, real-time"), (r"real-time tactics", "real time tactics, strategy"),
    (r"turn-based (strategy|tactics)", "turn-based strategy, turn-based tactics, strategy"), (r"strategy", "strategy"),
    (r"social simulation|life sim", "life sim, simulation, relaxing"), (r"farm", "farming sim"),
    (r"construction and management|business sim|city.build", "management, building, simulation"), (r"simulation", "simulation"),
    (r"hack.and.slash", "hack and slash, action, combat"), (r"character action", "character action game, spectacle fighter"),
    (r"beat 'em up|beat ‘em up", "beat 'em up, action"), (r"musou|warriors", "hack and slash, musou, action"),
    (r"first-person shooter", "fps, shooter, first-person, action"), (r"third-person shooter", "third-person shooter, shooter, third person, action"),
    (r"scrolling shooter|shoot 'em up", "shoot 'em up, arcade, shooter"), (r"run and gun", "shooter, action, arcade"),
    (r"fighting", "fighting, pvp, action"), (r"platform fight", "platformer, party game"),
    (r"kart racing", "racing, combat racing, arcade, local multiplayer"), (r"racing", "racing, driving"),
    (r"party", "party game, local multiplayer, casual"), (r"minigame", "minigames, casual"),
    (r"association football", "football (soccer), sports"), (r"golf", "golf, sports"), (r"tennis", "tennis, sports"), (r"baseball", "baseball, sports"),
    (r"sports", "sports"), (r"exergam|fitness", "sports, casual"),
    (r"rhythm|\bmusic video games?", "rhythm, music"), (r"stealth", "stealth"), (r"survival horror", "survival horror, horror"), (r"horror", "horror"),
    (r"roguelike|roguelite", "roguelike, roguelite, replay value"), (r"dungeon crawl", "dungeon crawler, rpg"),
    (r"sandbox", "sandbox"), (r"survival", "survival"), (r"open.world", "open world, exploration"), (r"monster.taming|pok[eé]mon", "creature collector, rpg, cute"),
    (r"deck-building|card", "card game"), (r"board game", "board game"), (r"educational", "education"), (r"battle royale", "battle royale, multiplayer"),
    (r"massively", "massively multiplayer, multiplayer"), (r"level editor", "level editor"),
    (r"cooperative", "co-op, multiplayer, local co-op"), (r"multiplayer", "multiplayer"), (r"single-player", "singleplayer"),
    (r"female protagonist", "female protagonist"), (r"gender-selectable|customizable avatar", "character customization"),
    (r"post-apocalyptic", "post-apocalyptic"), (r"high fantasy|\bfantasy video", "fantasy"), (r"science fiction|space opera|fictional planets", "sci-fi"),
    (r"cyberpunk", "cyberpunk"), (r"steampunk", "steampunk"), (r"\bmecha\b", "mechs"), (r"dragons", "dragons"), (r"time travel", "time travel"),
    (r"robots", "robots"), (r"aliens|extraterrestrial", "aliens"), (r"pirates", "pirates"), (r"vampires", "vampires"), (r"demons", "demons"),
    (r"ghosts|haunted", "supernatural"), (r"set in outer space|space-themed", "space"), (r"middle ages|medieval", "medieval"), (r"mytholog", "mythology"),
    (r"multiple endings", "multiple endings"), (r"comedy|parod", "comedy, funny"), (r"high school", "anime"), (r"psychological", "psychological"),
    (r"underwater", "underwater"), (r"lgbtq", "lgbtq+"), (r"fishing", "fishing"), (r"asymmetrical", "multiplayer"), (r"cozy", "cozy, relaxing, cute"),
]]
# Mots du texte (introduction et gameplay) -> étiquette, à partir de deux mentions
TEXTE = {r"open[- ]world": "open world", r"explor": "exploration", r"puzzles?": "puzzle", r"platforming": "platformer", r"turn-based": "turn-based combat",
         r"party members?|party of": "party-based rpg", r"craft(ing|ed)?": "crafting", r"boss(es)?": "combat", r"stealth": "stealth", r"rhythm": "rhythm",
         r"multiplayer": "multiplayer", r"co-?op(erative)?": "co-op", r"collect(ed|ing|ibles?)?": "collectathon", r"side-scrolling": "side scroller",
         r"two-dimensional|2d": "2d", r"three-dimensional|3d": "3d", r"first-person": "first-person", r"third-person": "third person", r"top-down|overhead": "top-down",
         r"isometric": "isometric", r"minigames?|mini-games?": "minigames", r"dungeons?": "dungeon crawler", r"combo(s)?": "combat", r"real-time": "real-time",
         r"grid(s|-based)?": "grid-based movement", r"dialogue": "dialogue heavy", r"choices?": "choices matter", r"endings?": "multiple endings",
         r"characters? customi[sz]": "character customization", r"build(ing|ings)?": "building", r"physics": "physics", r"weapons?": "action",
         r"magic(al)?": "magic", r"fish(ing)?": "fishing", r"decorat": "decorating", r"romanc": "romance", r"swords?": "swordplay", r"track[s]?": "racing"}


def etiquettes(j):
    """Étiquettes proches de celles de Steam, de la plus sûre à la moins sûre."""
    points = {}

    def ajouter(noms, p):
        for k, n in enumerate(noms):
            points[n] = points.get(n, 0) + p / (1 + 0.25 * k)
    genres = (j.get("genre") or "").lower() + " | " + " | ".join(sorted(set(j.get("genres") or [])))
    cats = " | ".join(c for c in j.get("categories") or [] if not re.match(r"(video )?games? (scored|developed)|video games (developed|scored)|.*(award|winners)|cancelled", c))
    for motif, noms in REGLES:
        if motif.search(genres):
            ajouter(noms, 6)
        if motif.search(cats):
            ajouter(noms, 3)
        if motif.search((j.get("modes") or "").lower()):
            ajouter(noms, 1)
    corps = (j.get("corps") or "").lower()
    for motif, nom in TEXTE.items():
        n = len(re.findall(r"\b" + motif, corps))
        if n >= 2 or (nom in points and n):
            ajouter([nom], min(n, 6) * 0.5)
    if re.search(r"nintendo (entertainment planning|epd|switch-only)", cats) and "horror" not in points:
        ajouter(["family friendly", "colorful"], 1)
    if "rpg" in points and re.search(r"developed in japan", " ".join(j.get("categories") or [])):
        ajouter(["jrpg"], 5.5 if "tactical rpg" not in points and "action rpg" not in points else 2)
        ajouter(["anime", "story rich"], 1.5)
    if "3d platformer" in points and "2d platformer" in points:
        points.pop("2d platformer" if points["3d platformer"] >= points["2d platformer"] else "3d platformer")
    if "singleplayer" in points:   # vrai de presque tout : ne doit pas passer devant ce qui distingue le jeu
        points["singleplayer"] = 0.5
    return [t for t, _ in sorted(points.items(), key=lambda x: -x[1])][:20]


def recolter():
    jeux = lister()
    print(f"{len(jeux)} jeux Switch avec un article, {sum(bool(j['steam']) for j in jeux.values())} aussi sur Steam")
    seuls = [j for j in jeux.values() if not j["steam"]]
    pages = wiki([j["article"] for j in seuls], 50, prop="revisions", rvprop="content", rvslots="main")
    gardes = []
    for j in seuls:
        rev = (pages.get(j["article"]) or {}).get("revisions")
        if not rev:
            continue
        t = sans_refs(rev[0]["slots"]["main"]["content"])
        j.update(note=note_critique(t), genre=texte(champ(t, "genre")), modes=texte(champ(t, "modes")), plateformes=texte(champ(t, "platforms?")), corps=jeu_section(t)[:9000])
        if j["note"] and j["note"] >= NOTE_MIN and re.search(r"switch", champ(t, "platforms?"), re.I):   # l'infobox confirme la console
            gardes.append(j)
    print(f"{len(seuls)} hors Steam, {sum(bool(j.get('note')) for j in seuls)} avec une note Metacritic, {len(gardes)} à {NOTE_MIN} ou plus")
    infos = wiki([j["article"] for j in gardes], 20, prop="extracts|pageimages|categories", exintro=1, explaintext=1, exsentences=2, exlimit=20,
                 piprop="thumbnail", pithumbsize=500, pilicense="any", pilimit=50, cllimit="max", clshow="!hidden")
    for j in gardes:
        p = infos.get(j["article"]) or {}
        j.update(resume=p.get("extract"), image=((p.get("thumbnail") or {}).get("source") or "").split("?")[0] or None, categories=[c["title"][9:].lower() for c in p.get("categories", [])])
    return jeux, gardes


def chercher_images(jeux):
    """Pochettes des jeux console du sheet : {titre: adresse}. Titre exact d'abord (une recherche libre confond les suites)."""
    essais = {t: [f"{t} ({a} video game)", f"{t} (video game)", t] for t, a in jeux}
    pages, out = {}, {}
    noms = sorted({n for l in essais.values() for n in l})
    for k in range(0, len(noms), 50):
        q = appel(WIKI, {"action": "query", "format": "json", "formatversion": 2, "redirects": 1, "titles": "|".join(noms[k:k + 50]),
                         "prop": "pageimages", "piprop": "thumbnail", "pithumbsize": 500, "pilicense": "any", "pilimit": 50})["query"]
        img = {p["title"]: (p.get("thumbnail") or {}).get("source") for p in q.get("pages", [])}
        suit = {x["from"]: x["to"] for x in q.get("normalized", [])}, {x["from"]: x["to"] for x in q.get("redirects", [])}
        for n in noms[k:k + 50]:
            v = suit[0].get(n, n)
            pages[n] = img.get(suit[1].get(v, v))
    for t, l in essais.items():
        out[t] = next((pages[n] for n in l if pages.get(n)), None)
    return {t: u.split("?")[0] for t, u in out.items() if u}


# Jouable ailleurs aujourd'hui (PC, consoles récentes, mobile) ; une vieille console ne compte pas : Super Mario Galaxy reste un jeu Switch
AILLEURS = re.compile(r"windows|macos|linux|playstation [45]|xbox (one|series|cloud)|\bios\b|android|stadia")
HORS_JEU = re.compile(r"expansion packs|downloadable content")
ARRETE = re.compile(r"inactive (massively )?multiplayer|discontinued|delisted")


def hors_jeu(j):
    """Extensions et jeux en ligne fermés. Un jeu Wii U ou 3DS au serveur coupé reste jouable sur Switch (Mario Kart 8)."""
    c = " | ".join(j.get("categories") or [])
    return bool(HORS_JEU.search(c) or (ARRETE.search(c) and not re.search(r"wii u games|nintendo 3ds games", c)))


def fiche(j):
    titre = re.sub(r"\s*\((?:\d{4} )?(?:video )?game\)$", "", j["article"])
    g = {"title": titre, "platform": "Switch" if "Nintendo Switch" in j["consoles"] else "Switch 2", "date": j.get("date_switch") or j["date"],
         "metacritic": {"critic": j["note"]}, "tags": etiquettes(j), "image": j.get("image"), "resume": (j.get("resume") or "").strip(),
         "article": "https://en.wikipedia.org/wiki/" + j["article"].replace(" ", "_")}
    if re.search(r"co-?op", " ".join([j.get("modes") or "", *(j.get("categories") or [])]), re.I):
        g["coop"] = 1
    if AILLEURS.search(" | ".join(j.get("categories") or []) + " | " + (j.get("plateformes") or "").lower()):
        g["ailleurs"] = 1
    return {k: v for k, v in g.items() if v}


def main():
    f = DATA / "console_games.json"
    ancien = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
    code = hashlib.sha1(Path(__file__).read_bytes()).hexdigest()[:12]   # empreinte, pas la taille : deux versions peuvent avoir la même. le code a changé : on refait sans attendre
    if ancien.get("code") == code and (dt.date.today() - dt.date.fromisoformat(ancien["jour"])).days < 3 and "--forcer" not in sys.argv:
        print("Jeux Switch : liste récente, rien à faire")
        return 0
    jeux, gardes = recolter()
    games = sorted((fiche(j) for j in gardes if not hors_jeu(j)), key=lambda g: g["title"])
    print("Écartés :", ", ".join(j["article"] for j in gardes if hors_jeu(j)))
    if len(games) < max(50, len(ancien.get("games", [])) // 2):
        print(f"Récolte trop petite ({len(games)}), l'ancienne liste est gardée")
        return 1
    sheet = json.loads((DATA / "sheet_games.json").read_text(encoding="utf-8"))["games"]
    images = chercher_images([(g["title"], g.get("year")) for g in sheet if g.get("platform") != "PC"])
    c = lambda o: json.dumps(o, ensure_ascii=False, separators=(",", ":"))
    entete = {"jour": dt.date.today().isoformat(), "code": code, "images": images, "sur_switch": sorted({j["steam"] for j in jeux.values() if j["steam"]})}
    f.write_text(c(entete)[:-1] + ',"games":[\n' + ",\n".join(map(c, games)) + "\n]}\n", encoding="utf-8")
    print(f"{len(games)} jeux Switch écrits, {len(images)} pochettes pour le sheet, {len(entete['sur_switch'])} jeux Steam aussi sur Switch")
    return 0


if __name__ == "__main__":
    sys.exit(main())
