"""Tests hors ligne du robot Switch : lecture des articles et étiquettes."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import fetch_switch as f  # noqa: E402

ARTICLE = """{{Infobox video game
| title = Exemple
| platforms = [[Nintendo Switch]], [[Wii U]]
| genre = [[Metroidvania]]<ref>x 12/100</ref>
| modes = [[Single-player video game|Single-player]]
}}
'''Exemple''' is a game about [[exploration]].
== Gameplay ==
The player explores a 2D world. Exploration and puzzles; more puzzles.
== Reception ==
{{Video game reviews
| MC = {{abbr|WIIU|Wii U}}: 71/100<ref name="a">{{cite|n=1}}</ref><br>{{abbr|NS|Nintendo Switch}}: 88/100
| IGN = 9/10
}}
"""


def test_note_switch():
    t = f.sans_refs(ARTICLE)
    assert f.note_critique(t) == 88 and f.texte(f.champ(t, "genre")).strip() == "Metroidvania"
    assert f.note_critique("{{Video game reviews\n| MC = 74/100\n}}") == 74 and f.note_critique("rien") is None


def test_note_par_console_et_references():
    # Extrait réel de l'article Mario Kart 8 (23/12/2026)
    t = f.sans_refs("""A<ref name="a/b" /> reste
{{Video game reviews
| NS = true
| VB_NS = 90/100<ref name=VB/>
<!-- Aggregators -->| MC_WIIU = 88/100<ref name="metacritic" />{{efn|Score based on 82 reviews<ref name="metacritic" />|name=MCWIIU}}
| MC_NS = 92/100<ref name="MCNS" />{{Efn|Score based on 95 reviews<ref name="MCNS" />|name=MCScore}}
| OC_WIIU = 88% recommend<ref>{{cite web|url=https://x}}</ref>
}}""")
    assert "reste" in t and f.note_critique(t) == 92
    assert f.note_critique("{{Video game reviews\n| MC = 79\n}}") == 79 and f.note_critique("{{Video game reviews\n| MC = wikidata\n}}") is None


def test_etiquettes_et_fiche():
    t = f.sans_refs(ARTICLE)
    j = {"article": "Exemple (2021 video game)", "consoles": ["Nintendo Switch"], "date": "2021-10-08", "note": 88, "genres": ["metroidvania"], "genre": "Metroidvania",
         "modes": "Single-player", "corps": f.jeu_section(t), "categories": ["side-scrolling platformers", "video games featuring female protagonists", "cooperative video games"]}
    g = f.fiche(j)
    assert g["title"] == "Exemple" and g["platform"] == "Switch" and g["coop"] and "metroidvania" in g["tags"][:4]
    assert "ailleurs" not in g and f.fiche({**j, "categories": ["windows games"]})["ailleurs"]
    assert {"exploration", "puzzle", "2d platformer", "female protagonist"} <= set(g["tags"]) and g["tags"].index("singleplayer") > 3


def test_images_titre_exact(monkeypatch):
    monkeypatch.setattr(f, "appel", lambda u, d: {"query": {"pages": [{"title": "Pikmin 4", "thumbnail": {"source": "https://x/p4.jpg?utm=1"}}, {"title": "Autre"}]}})
    assert f.chercher_images([("Pikmin 4", 2023), ("Inconnu", 2020)]) == {"Pikmin 4": "https://x/p4.jpg"}


def test_hors_jeu():
    assert f.hors_jeu({"categories": ["inactive multiplayer online games", "nintendo switch games"]})
    assert not f.hors_jeu({"categories": ["inactive multiplayer online games", "wii u games"]})
    assert f.hors_jeu({"categories": ["video game expansion packs", "wii u games"]})
