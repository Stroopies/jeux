const test = require("node:test"), assert = require("node:assert");
const S = require("../../series.js");
const fiche = (id, titre) => ({ id, titre, annee: 2020, note: 8, votes: 5000, genres: [] });
const robot = { fiches: [
  { cle: "a", confiance: "sur", serie: fiche("t1", "A"), dates: { saisons: 3, derniere: "2026-01-01" } },
  { cle: "b", confiance: "doute", serie: fiche("t2", "B"), autres: [fiche("t3", "B")] },
  { cle: "c", confiance: "sur", serie: fiche("t4", "C"), dates: { saisons: 2, suite: { saison: 3, date: "2027-02-01" } } }],
  nouveautes: [{ ...fiche("t9", "Neuve"), dates: null }, { ...fiche("t1", "A"), dates: null }] };
const liste = [{ cle: "a", t: "A", s: "fini", n: 9, sa: 3 }, { cle: "b", t: "B", s: "repere" }, { cle: "c", t: "C", s: "fini", n: 7 }, { cle: "d", t: "D", s: "fini", sa: 2, d: "2027" }];

test("fusion : import, robot et actions", () => {
  const xs = S.fusion(liste, robot, { t9: { s: "envie", titre: "Neuve" } }), p = id => xs.find(x => x.id === id);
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
