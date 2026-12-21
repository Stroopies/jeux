// Tests hors ligne du score v2 : node --test tests/js
const test = require("node:test"), assert = require("node:assert");
const S = require("../../scoring.js");

const notes = [
  { title: "Xenoblade 2", tags: ["jrpg", "open world", "anime"], note: 9 },
  { title: "Celeste", tags: ["platformer", "pixel graphics", "difficult"], note: 8 },
  { title: "Dragon Quest XI", tags: ["jrpg", "turn-based combat", "anime"], note: 6 },
  { title: "FIFA", tags: ["sports", "football"], note: 4 },
];
const jeu = (title, tags, steamdb, steamdbN) => ({ id: "t:" + title, title, tags, steamdb, steamdbN });

test("note SteamDB recalculée", () => {
  assert.equal(Math.round(S.steamdbRating(139000, 4000) * 100) / 100, 95.88);
  assert.equal(S.steamdbRating(0, 0), null);
});

test("tranches d'avis et plancher de 100 avis", () => {
  assert.equal(S.tranche(jeu("a", [], 90, 99)), null);
  assert.equal(S.tranche(jeu("a", [], 90, 150)), "petit");
  assert.equal(S.tranche(jeu("a", [], 90, 5000)), "moyen");
  assert.equal(S.tranche(jeu("a", [], 90, 50000)), "gros");
  assert.equal(S.tranche({ metacritic: { critic: 88 } }), "console");
});

test("un petit jeu excellent n'est pas écrasé par un gros jeu moyen", () => {
  const c = [jeu("Petit top", ["sports"], 97, 500), jeu("Petit moyen", ["sports"], 85, 600),
             jeu("Gros moyen", ["sports"], 88, 90000), jeu("Gros top", ["sports"], 96, 100000)];
  const r = Object.fromEntries(S.classer(c, notes).map(x => [x.g.title, x.qualite]));
  assert.ok(r["Petit top"] > r["Gros moyen"]);
});

test("la ressemblance favorise les jeux proches des jeux aimés et cite un voisin", () => {
  const c = [jeu("JRPG", ["jrpg", "open world", "anime"], 90, 5000), jeu("Foot", ["sports", "football"], 90, 5000)];
  const res = S.classer(c, notes);
  const jrpg = res.find(x => x.g.title === "JRPG"), foot = res.find(x => x.g.title === "Foot");
  assert.ok(jrpg.gouts > foot.gouts);
  assert.equal(jrpg.r.voisins[0].title, "Xenoblade 2");
});

test("au plus 3 jeux d'un même genre dans les 20 premiers", () => {
  const liste = Array.from({ length: 30 }, (_, i) => ({ score: 1 - i / 100, genre: i < 10 ? "rythme" : "autre" + i }));
  const ord = S.ordonner(liste, x => x.genre);
  assert.equal(ord.slice(0, 20).filter(x => x.genre === "rythme").length, 3);
  assert.equal(ord.length, 30);
});

test("un jeu noté en pause n'est pas comparé à lui-même", () => {
  const g = jeu("Hades", ["roguelike", "action"], 95, 50000);
  const [x] = S.classer([g], [...notes, { id: g.id, title: "Hades", tags: g.tags, note: 9 }]);
  assert.ok(x.r.voisins.every(v => v.title !== "Hades"));
});
