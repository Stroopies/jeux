// Tests hors ligne du score v5 : node --test tests/js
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
  assert.equal(jrpg.a.plus[0].title, "Xenoblade 2");
  assert.ok(foot.a.moins[0].title === "FIFA" && foot.gouts < foot.base);   // une note basse fait baisser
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
  assert.ok([...x.a.plus, ...x.a.moins].every(v => v.title !== "Hades"));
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
  const mk = (p, k, o) => Array.from({ length: k }, (_, i) => ({ g: { id: p + i }, score: 0.5, verdict: "À considérer", inconnu: false, ...o }));
  const res = [...mk("a", 50, { verdict: "Pour toi" }), ...mk("b", 50, { inconnu: true }), ...mk("c", 200, {}), ...mk("d", 9, { score: null })];
  const l = S.tirerTest(res, 30), nb = p => l.filter(i => i[0] === p).length;
  assert.deepEqual([nb("a"), nb("b"), nb("c"), new Set(l).size], [10, 10, 10, 30]);
  assert.equal(S.tirerTest(res.slice(0, 5), 30).length, 5);
});
test("genre inconnu : jugé sur le public ; plus un jeu ressemble, plus les goûts pèsent", () => {
  const n = [...Array(12)].map((_, i) => ({ id: "n" + i, title: "n" + i, tags: ["idle", "clic"], note: i % 2 ? 9 : 5 })).concat([{ id: "m", title: "m", tags: ["foot"], note: 2 }, { id: "b", title: "b", tags: ["rythme"], note: 10 }]);
  const c = [jeu("voile top", ["voile"], 97, 500), jeu("voile bof", ["voile"], 76, 500), jeu("foot", ["foot"], 90, 500), jeu("rythme", ["rythme"], 80, 500), jeu("mixte", ["voile", "rythme"], 85, 500)];
  const R = Object.fromEntries(S.classer(c, n).map(x => [x.g.title, x]));
  assert.ok(R["voile top"].part === 0 && R["voile top"].prevu === R["voile top"].public && R["voile top"].prevu > R["voile bof"].prevu + 0.5);
  assert.ok(R.rythme.part > R.mixte.part && R.mixte.part > 0 && R.rythme.part > 0.75);
  assert.ok(R.rythme.prevu > R.foot.prevu + 1);                    // aimé mais moins bien noté du public
});
test("copie ratée d'un jeu adoré : tout en bas ; crème d'un genre où il n'a testé que du moyen : peu pénalisée", () => {
  const fond = [...Array(100)].map((_, i) => jeu("f" + i, ["f" + (i % 9)], 78 + i * 0.19, 500));
  const note = (title, tags, note, steamdb) => ({ id: title, title, tags, note, steamdb, steamdbN: 500 });
  const n = [note("adoré", ["a", "b"], 10, 96), note("bof", ["c", "d"], 4, 79), ...[...Array(10)].map((_, i) => note("k" + i, ["k" + i], 7, 86))];
  const R = Object.fromEntries(S.classer([...fond, jeu("copie ratée", ["a", "b"], 45, 500), jeu("copie moyenne", ["a", "b"], 80, 500), jeu("copie réussie", ["a", "b"], 95, 500), jeu("crème", ["c", "d"], 97, 500), jeu("bof 2", ["c", "d"], 79, 500)], n).map(x => [x.g.title, x]));
  const sansNote = S.classer([...fond, jeu("copie", ["a", "b"], 45, 500)], [{ id: "m", title: "Minecraft", tags: ["a", "b"], note: 10 }, ...n.slice(1)]).find(x => x.g.title === "copie");
  assert.ok(sansNote.prevu < 5);
  assert.ok(R["copie ratée"].prevu < 4.5 && R["copie moyenne"].prevu < R["copie réussie"].prevu - 1 && R["copie réussie"].prevu > 8);
  assert.ok(R["crème"].prevu > R["bof 2"].prevu + 1.5 && R["crème"].prevu > 6.5 && R["crème"].a.moins[0].garde < 0.5);
});
test("exemple de Gaylor : le 6 très ressemblant l'emporte sur le 10 peu ressemblant", () => {
  const n = [{ id: "a", title: "proche", tags: ["x", "y", "z"], note: 5 }, { id: "b", title: "loin", tags: ["w", "z", "v", "u"], note: 10 }, ...[...Array(10)].map((_, i) => ({ id: "k" + i, title: "k" + i, tags: ["k" + i], note: 7 }))];
  const [x] = S.classer([jeu("g", ["x", "y", "z"], 85, 500), jeu("h", ["q"], 85, 500)], n);
  assert.ok(x.gouts < x.base && x.a.moins[0].title === "proche");
});
test("test d'envie : ses réponses déplacent la prévision, et celle d'un jeu testé ignore sa propre réponse", () => {
  const cand = Array.from({ length: 60 }, (_, i) => ({ id: "c" + i, title: "c" + i, tags: [i % 2 ? "cute" : "gore", "t" + (i % 7)], steamdb: 85, steamdbN: 500 }));
  const env = cand.slice(0, 30).map((g, i) => ({ id: g.id, tags: g.tags, note: i % 2 ? 9 : 2, origine: "recent" })); env[0].note = 10;
  const res = S.classer(cand, [], env);
  assert.ok(res[31].gouts > res[30].gouts + 0.5);
  assert.ok(res[0].gouts < res[1].gouts);   // noté 10 au test, mais prévu comme les autres « gore »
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
test("aucune note : seul le public compte", () => {
  const vide = S.classer([jeu("a", ["x"], 60, 500), jeu("b", ["y"], 85, 500), jeu("c", ["z"], 97, 500)], []);
  assert.ok(vide.every(x => x.part === 0 && x.prevu === x.public) && Math.abs(vide[1].prevu - 7) < 0.01 && vide[2].prevu > 7.3);
});
test("goûts par tag : écart à la moyenne, un seul jeu ne fait pas un goût", () => {
  const n = [...Array(6)].map((_, i) => ({ title: "a" + i, note: 9, tags: ["bien", "tous"] })).concat([...Array(6)].map((_, i) => ({ title: "b" + i, note: 5, tags: ["bof", "tous"] })), [{ title: "c", note: 9, tags: ["rare"] }]);
  const g = Object.fromEntries(S.goutsParTag(n, [{ note: 10, origine: "x", tags: ["bien"] }, { note: 2, origine: "x", tags: ["bof"] }]).map(x => [x.tag, x]));
  assert.ok(g.bien.gout > 1 && g.bof.gout < -1 && Math.abs(g.tous.gout) < 0.2 && g.rare.gout < 0.5);
  assert.equal(g.bien.jeux.length, 6); assert.equal(g.bien.moyenne, 9); assert.equal(g.bien.envies.length, 1);
});
test("note prévue d'un jeu déjà noté : identique à celle sans sa note, et somme des apports exacte", () => {
  const c = Array.from({ length: 40 }, (_, i) => jeu("c" + i, ["t" + (i % 8), "u" + (i % 3)], 85, 500));
  const n = [["a", "t1", 10], ["b", "t1", 9], ["d", "t2", 5], ["e", "u1", 6]].map(([id, x, note]) => ({ id, title: id, tags: [x], note }));
  const g = { id: "a", tags: ["t1"], steamdb: 85, steamdbN: 500 }, avec = S.classer(c, n).estimer(g).prevu, sans = S.classer(c, n.slice(1)).estimer({ ...g, id: "z" }).prevu;
  assert.ok(Math.abs(avec - sans) < 0.6 && avec > 7);
  for (const x of S.classer(c, n)) assert.ok(Math.abs(x.part * Math.max(1, Math.min(10, x.base + x.malus + x.a.jeux + x.a.test)) + (1 - x.part) * x.public - x.prevu) < 1e-9);
  assert.ok(S.classer(c, n).estimer({ id: "a", tags: ["t1"] }).partiel);
});
test("tags partagés avec un jeu noté", () => {
  const R = S.classer([jeu("c", ["t1", "u2"], 85, 500), jeu("d", ["t2"], 85, 500)], [{ id: "a", title: "a", tags: ["t1", "u3"], note: 9 }]);
  assert.deepEqual(R.communs(R[0].g, R[0].a.plus[0].i), ["t1"]);
});

test("au plus 2 jeux inspirés du même jeu noté dans les 20 premiers", () => {
  const l = Array.from({ length: 30 }, (_, i) => ({ score: 1 - i / 100, a: { proche: { i: i < 8 ? 1 : 100 + i, s: 0.5 } } }));
  assert.equal(S.ordonner(l, () => null).slice(0, 20).filter(x => x.a.proche.i === 1).length, 2);
});

test("le plus ressemblant est cité, pas le mieux noté", () => {
  const n = [{ id: "aw", title: "Animal Well", tags: ["x", "y", "z"], note: 9 }, { id: "hk", title: "Hollow Knight", tags: ["x", "y", "k", "l"], note: 10 }, ...[...Array(8)].map((_, i) => ({ id: "n" + i, title: "n" + i, tags: ["n" + i], note: 7 }))];
  const [x] = S.classer([jeu("MONOMOON", ["x", "y", "z", "k"], 93, 2339), jeu("b", ["q"], 85, 500)], n);
  assert.ok(x.a.proche.title === "Animal Well" && x.a.proche.s === x.a.connu);
});

test("pilier et suite du test : haut de liste, varié, mélangé", () => {
  const v = (title, apport) => ({ title, apport });
  assert.equal(S.pilier({ jeux: 1, test: 0, plus: [v("X", 0.8)] }).title, "X");
  assert.equal(S.pilier({ jeux: 1, test: 0, plus: [v("X", 0.5)] }), null);
  assert.equal(S.pilier({ jeux: 0.1, test: 0, plus: [v("X", 0.1)] }), null);
  const res = Array.from({ length: 200 }, (_, i) => ({ g: { id: i }, score: 1 - i / 200, verdict: i < 10 ? "Pour toi" : "À considérer", a: { proche: { i: i < 20 ? 0 : i } } }));
  const l = S.tirerHaut(res, 30);
  assert.ok(new Set(l).size === 30 && l.filter(i => i < 20).length >= 3 && l.filter(i => i < 41).length >= 24);
});

test("18+ : le public départage à peine, mais un jeu vraiment mauvais descend quand même", () => {
  const fond = [...Array(100)].map((_, i) => jeu("f" + i, ["f" + (i % 9)], 78 + i * 0.19, 500)), n = [...Array(10)].map((_, i) => ({ id: "k" + i, title: "k" + i, tags: ["k" + i], note: 7, steamdb: 86, steamdbN: 500 }));
  const l = [...fond, jeu("top", ["z"], 97, 500), jeu("bof", ["z"], 80, 500), jeu("nul", ["z"], 40, 500)];
  const p = o => Object.fromEntries(S.classer(l, n, [], o).map(x => [x.g.title, x.prevu])), a = p({ ecart: S.ECART_ADULTE }), b = p();
  assert.ok(a.top - a.bof < 0.8 && b.top - b.bof > 1 && a.nul < a.bof - 2);
});

test("sélection variée : 20 places, puis le reste strictement par note", () => {
  const l = Array.from({ length: 60 }, (_, i) => ({ score: 1 - i / 100, genre: i < 30 ? "A" : "g" + i })), v = S.ordonner(l, x => x.genre);
  assert.deepEqual([v.length, v.variee, v.slice(0, 20).filter(x => x.genre === "A").length], [60, 20, 3]);
  assert.ok(v.slice(20).every((x, i, r) => !i || r[i - 1].score >= x.score));
  assert.equal(S.ordonner(l.slice(0, 30), x => x.genre).variee, 3);   // un seul genre : pas de vraie sélection
});

test("familles de tags : chaque tag du catalogue est rangé une seule fois", () => {
  const lire = f => JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "../../data", f)));
  const tous = lire("taxo.json").familles.flatMap(f => f.tags), rangees = new Set(tous);
  assert.equal(rangees.size, tous.length);
  const oublies = Object.values(lire("catalogue_games.json").tags).filter(t => !rangees.has(t));
  assert.ok(oublies.length < 15, oublies.join(", "));   // un nouveau tag Steam va dans « Divers » en attendant
});
