const test = require("node:test"), assert = require("node:assert");
const S = require("../../series.js");
const fiche = (id, titre) => ({ id, titre, annee: 2020, note: 8, votes: 5000, genres: [] });
const robot = { fiches: [
  { cle: "a", confiance: "sur", serie: fiche("t1", "A"), dates: { saisons: 3, derniere: "2026-01-01" } },
  { cle: "b", confiance: "doute", serie: fiche("t2", "B"), autres: [fiche("t3", "B")] },
  { cle: "c", confiance: "sur", serie: fiche("t4", "C"), dates: { saisons: 2, suite: { saison: 3, date: "2027-02-01" } } }] };
const cat = [{ id: "t9", t: "Neuve", a: 2026, g: ["Drama"], n: 8.9, v: 4000, c: 7.84, d: "2026-06-01", w: 5, sa: 1 }, { id: "t1", t: "A", a: 2020, g: ["Crime"], n: 8.1, v: 67000, c: 8.02, d: "2020-01-01", w: 9, sa: 5 }];
const liste = [{ cle: "a", t: "A", s: "fini", n: 9, sa: 3 }, { cle: "b", t: "B", s: "repere" }, { cle: "c", t: "C", s: "fini", n: 7 }, { cle: "d", t: "D", s: "fini", sa: 2, d: "2027" }];

test("fusion : import, robot et actions", () => {
  const xs = S.fusion(liste, robot, { t9: { s: "envie", titre: "Neuve" } }, cat), p = id => xs.find(x => x.id === id);
  assert.equal(xs.length, 5);
  assert.equal(p("t1").vu, 2);
  assert.equal(p("c:b").doute.length, 2);
  assert.equal(p("t4").vu, 2);
  assert.equal(p("t9").s, "envie");
});
test("suites : sortie, datée, annoncée", () => {
  const xs = S.fusion(liste, robot, {}), q = id => S.suite(xs.find(x => x.id === id));
  assert.deepEqual([q("t1").type, q("t1").saison], ["sortie", 3]);
  assert.deepEqual([q("t4").type, q("t4").date], ["datee", "2027-02-01"]);
  assert.deepEqual([q("c:d").type, q("c:d").texte], ["annoncee", "2027"]);
  assert.equal(S.suite({ s: "envie" }), null);
});
test("sélections et filtres", () => {
  const xs = S.fusion([], { fiches: [] }, {}, cat), ids = v => S.selection(xs, v, "2026-12-22").map(x => x.id);
  assert.deepEqual(ids("populaires"), ["t1", "t9"]);
  assert.deepEqual(ids("meilleures"), ["t1", "t9"]);
  assert.deepEqual(ids("nouvelles"), ["t9"]);
  assert.ok(S.score(8.1, 67000) > S.score(8.9, 4000));
  assert.ok(S.passe(cat[1], { genres: ["Crime"], sortie: "2020", longueur: "4" }) && !S.passe(cat[0], { genres: ["Crime"], sortie: "", longueur: "" }));
});
test("apprentissage : une chaîne bien notée remonte, borné, rien sous 20 notes", () => {
  const xs = Array.from({ length: 30 }, (_, i) => ({ s: "fini", n: i % 2 ? 9 : 6, k: { g: ["Drama"], ch: i % 2 ? "HBO" : "Autre", l: "English", c: 8, v: 50000, ep: 20 } }));
  const G = S.apprendre(xs), h = S.ajuster(xs[1].k, G), o = S.ajuster(xs[0].k, G);
  assert.ok(h.a > 0.4 && h.a <= 0.8 && o.a < -0.4 && h.pourquoi[0][0] === "c:HBO");
  assert.equal(S.apprendre(xs.slice(0, 10)), null);
  assert.equal(S.ajuster(xs[0].k, null).a, 0);
});
test("populaires : période du dernier épisode", () => {
  const x = (id, de, w) => ({ id, k: { w, c: 8, de, g: [] } }), xs = [x("a", "2026-12-20", 5), x("b", "2026-11-10", 9), x("c", undefined, 20)];
  const ids = j => S.selection(xs, "populaires", "2026-12-22", j).map(y => y.id);
  assert.deepEqual(ids(31), ["a"]); assert.deepEqual(ids(92), ["b", "a"]); assert.deepEqual(ids(0), ["c", "b", "a"]);
});
