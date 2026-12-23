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

test("un remaster et l'original ne font qu'une fiche, avec la meilleure note", () => {
  const f = S.fusionnerEditions([
    { id: "s1", title: "The Wolf Among Us Remastered", steamdb: 89, steamdbN: 1715, recent: true, tags: ["a"] },
    { id: "s2", title: "The Wolf Among Us", steamdb: 96, steamdbN: 40582, hltb: 10, tags: ["a"] },
    { id: "s3", title: "Tomb Raider: Anniversary", tags: [] }, { id: "s4", title: "Tomb Raider", tags: [] },
    { id: "s5", title: "Dead Space", tags: [] }, { id: "s6", title: "Dead Space", tags: [] },
    { id: "s7", title: "Ori and the Blind Forest: Definitive Edition", steamdb: 96, steamdbN: 9000, tags: [] },
    { id: "s8", title: "Ori and the Blind Forest", steamdb: 99, steamdbN: 12, tags: [] },
  ]);
  assert.deepEqual(f.jeux.map(g => g.id), ["s2", "s3", "s4", "s5", "s6", "s7"]);
  assert.ok(f.jeux[0].recent && f.jeux[0].editions[0].id === "s1");
  assert.equal(f.alias.get("s1"), "s2");
});
test("les mentions d'édition sont retirées du titre", () => {
  for (const t of ["Skyrim Special Edition", "Skyrim: Game of the Year Edition", "Skyrim™ Remastered", "Skyrim - Definitive Edition Remastered", "Skyrim HD"]) assert.equal(S.sansEdition(t), "skyrim");
  assert.equal(S.sansEdition("The Last Edition"), "the");
});
test("test d'envie : tirage équilibré, sans doublon ni jeu sans note", () => {
  const mk = (p, k, o) => Array.from({ length: k }, (_, i) => ({ g: { id: p + i }, score: 0.5, verdict: "À considérer", qualite: 0.5, gouts: 0.5, ...o }));
  const res = [...mk("a", 50, { verdict: "Pour toi" }), ...mk("b", 50, { qualite: 0.9, gouts: 0.3 }), ...mk("c", 200, {}), ...mk("d", 9, { score: null })];
  const l = S.tirerTest(res, 30), nb = p => l.filter(i => i[0] === p).length;
  assert.deepEqual([nb("a"), nb("b"), nb("c"), new Set(l).size], [10, 10, 10, 30]);
  assert.equal(S.tirerTest(res.slice(0, 5), 30).length, 5);
});
test("genre peu exploré : un seul voisin très proche et noté 10 suffit à bien classer", () => {
  const n = [{ id: "a", title: "Seul", tags: ["marche", "espace"], note: 10 }, ...["x", "y", "z"].map(i => ({ id: i, title: i, tags: ["idle", "clic"], note: 8 }))];
  const v = tags => S.ressemblance(tags, S.profil(n, [["marche"], ["idle"]])).valeur;
  assert.ok(v(["marche", "espace"]) > 0.7 && v(["marche", "espace"]) < 1.2 * v(["idle", "clic"]));
});
test("test d'envie : ses réponses déplacent les goûts, sans figer le score des jeux notés", () => {
  const cand = Array.from({ length: 60 }, (_, i) => ({ id: "c" + i, title: "c" + i, tags: [i % 2 ? "cute" : "gore", "t" + (i % 7)], steamdb: 80 + i / 10, steamdbN: 500 }));
  const env = cand.slice(0, 30).map((g, i) => ({ id: g.id, tags: g.tags, note: i % 2 ? 9 : 2, origine: "recent" })); env[0].note = 10;
  const res = S.classer(cand, notes, env), moy = p => { const l = res.slice(30).filter(x => x.g.tags[0] === p); return l.reduce((s, x) => s + x.gouts, 0) / l.length; };
  assert.ok(moy("cute") > moy("gore") + 0.2);
  assert.ok(res[0].gouts < 0.6 && res.every(x => x.gouts >= 0 && x.gouts <= 1));
  assert.ok(res[31].envie.plus.includes("cute"));
  assert.equal(S.apprendreEnvies(env.slice(0, 5), new Map()), null);
});
test("catalogue : démos, VR et titres non traduits écartés", () => {
  for (const [t, g] of [["Tukoni: Prologue", []], ["Homicipher: Demo", []], ["Moss II VR", []], ["Job Simulator", ["vr", "funny"]], ["月影魅像-解放之羽-", []]]) assert.ok(S.intrus(t, g), t);
  for (const [t, g] of [["140", []], ["Thumper", ["rhythm", "music", "difficult", "vr"]], ["沉睡的法则 Things as They Are", []], ["Demolition Man", []]]) assert.ok(!S.intrus(t, g), t);
});
test("jeux adultes peu connus : notés dès 20 avis, comparés entre eux", () => {
  assert.equal(S.tranche({ adulte: 1, steamdb: 80, steamdbN: 25 }), "adulte");
  assert.equal(S.tranche({ steamdb: 80, steamdbN: 25 }), null);
  assert.equal(S.tranche({ adulte: 1, steamdb: 80, steamdbN: 5000 }), "moyen");
});
test("peu de jeux aimés : la qualité remplace les goûts, puis les goûts prennent leur place", () => {
  const c = Array.from({ length: 30 }, (_, i) => ({ id: "c" + i, title: "c" + i, tags: ["t" + (i % 5)], steamdb: 70 + i, steamdbN: 500 }));
  const vide = S.classer(c, []);
  assert.ok(vide.every(x => x.score === x.qualite && x.partGouts === 0));
  const trois = S.classer(c, Array.from({ length: 3 }, (_, i) => ({ id: "n" + i, title: "n" + i, tags: ["t1"], note: 9 })));
  assert.equal(trois[0].partGouts, 0.75);
});
test("goûts par tag : écart à la moyenne, un seul jeu ne fait pas un goût", () => {
  const n = [...Array(6)].map((_, i) => ({ title: "a" + i, note: 9, tags: ["bien", "tous"] })).concat([...Array(6)].map((_, i) => ({ title: "b" + i, note: 5, tags: ["bof", "tous"] })), [{ title: "c", note: 9, tags: ["rare"] }]);
  const g = Object.fromEntries(S.goutsParTag(n, [{ note: 10, origine: "x", tags: ["bien"] }, { note: 2, origine: "x", tags: ["bof"] }]).map(x => [x.tag, x]));
  assert.ok(g.bien.gout > 1 && g.bof.gout < -1 && Math.abs(g.tous.gout) < 0.2 && g.rare.gout < 0.5);
  assert.equal(g.bien.jeux.length, 6); assert.equal(g.bien.moyenne, 9); assert.equal(g.bien.envies.length, 1);
});
test("score estimé d'un jeu noté : sa propre note ne compte pas", () => {
  const c = Array.from({ length: 40 }, (_, i) => ({ id: "c" + i, title: "c" + i, tags: ["t" + (i % 8), "u" + (i % 3)], steamdb: 70 + i / 2, steamdbN: 500 }));
  const n = [["a", "t1"], ["b", "t1"], ["d", "t2"], ["seul", "unique"]].map(([id, t]) => ({ id, title: id, tags: [t], note: 9 }));
  const e = S.classer(c, n).estimer, x = id => e({ ...n.find(y => y.id === id), steamdb: 80, steamdbN: 500 });
  assert.ok(x("a").gouts > 0.8 && x("a").voisin.title === "b");      // un autre jeu proche est aimé
  assert.ok(x("seul").gouts < 0.6 && x("seul").voisin === null);     // rien d'autre ne lui ressemble
  assert.ok(e({ id: "a", tags: ["t1"] }).partiel);
});
test("explication des goûts : tags communs, tags qui éloignent, repères", () => {
  const c = Array.from({ length: 40 }, (_, i) => ({ id: "c" + i, title: "c" + i, tags: ["t" + (i % 8), "u" + (i % 5)], steamdb: 80, steamdbN: 500 }));
  const R = S.classer(c, [{ id: "a", title: "a", tags: ["t1", "u3"], note: 9 }]), e = R.expliquer(R.find(x => x.g.tags[0] === "t1" && x.g.tags[1] !== "u3"));
  assert.deepEqual(e.voisins[0].communs, ["t1"]);
  assert.equal(e.ecarts.length, 1); assert.ok(e.ecarts[0].startsWith("u"));
  assert.ok(e.haut >= e.mediane);
});
