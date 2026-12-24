const test = require("node:test"), assert = require("node:assert");
const F = require("../../films.js");
const k = (id, o = {}) => ({ id, t: id, a: 2020, g: ["Drama"], n: 8, v: 100000, c: 7.8, ...o });
const J = "2026-12-24";

test("fusion : lien, note du sheet, puis action de l'appli prioritaire", () => {
  const liste = [{ cle: "a", t: "A", s: "fini", n: 9 }, { cle: "b", t: "B", s: "repere" }, { cle: "z", t: "Zut", s: "fini" }];
  const robot = { fiches: [{ cle: "a", confiance: "manuel", serie: { id: "tt1", titre: "A", annee: 2020, note: 8, votes: 9 } }, { cle: "b", confiance: "sur", serie: { id: "tt2", titre: "B" } }, { cle: "z", confiance: "doute", serie: { id: "tt3", titre: "Zut", note: 5, votes: 10 } }] };
  const m = new Map(F.fusion(liste, robot, { tt2: { s: "envie", titre: "B" }, tt9: { s: "envie", titre: "Neuf", fiche: k("tt9") } }, [k("tt1"), k("tt4")]).map(x => [x.id, x]));
  assert.ok(m.get("tt1").n === 9 && m.get("tt2").s === "envie" && m.get("c:z").doute.length === 1 && m.get("tt4").s === null && m.get("tt9").k);
});
test("filtre « Moins d'un an » : remplace l'onglet Nouveaux", () => {
  const il = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10), f = { genres: [], sortie: "an", duree: "" };
  assert.deepEqual([il(30), il(400), undefined].map(d => F.passe({ id: "x", d, a: 2026, g: [] }, f)), [true, false, false]);
});
test("suites : seulement celles des films vus, pas déjà vues ni écartées", () => {
  const xs = [{ id: "1", s: "fini", k: k("1", { su: "2" }) }, { id: "2", s: null, k: k("2", { su: "3" }) }, { id: "3", s: null, k: k("3") }, { id: "4", s: "fini", k: k("4", { su: "5" }) }, { id: "5", s: "non", k: k("5") }];
  assert.deepEqual(F.suites(xs).map(o => [o.x.id, o.de.id]), [["2", "1"]]);
});
test("sélections : populaires sortis dans la période, à venir, meilleurs", () => {
  const xs = [k("vieux", { d: "2010-01-01", w: 900, c: 8 }), k("neuf", { d: "2026-11-01", w: 500, a: 2026, c: 7.2 }), k("futur", { d: "2027-03-01", w: 999, n: undefined, c: undefined }), k("sansdate", { a: 2026, w: 50, c: 6 })].map(x => ({ id: x.id, s: null, k: x }));
  const ids = (v, j) => F.selection(xs, v, J, j).map(x => x.id);
  assert.deepEqual(ids("populaires", 365), ["neuf", "sansdate"].slice(0, ids("populaires", 365).length));
  assert.deepEqual(ids("populaires", 0), ["vieux", "neuf", "sansdate"]);
  assert.deepEqual([ids("avenir"), ids("meilleurs"), ids("nouveaux")], [["futur"], ["vieux"], ["neuf"]]);
});
test("filtres : durée, sortie et genre ; score façon Top 250", () => {
  assert.ok(F.passe(k("a", { du: 95 }), { genres: [], sortie: "2020", duree: "100" }) && !F.passe(k("a"), { genres: [], sortie: "", duree: "100" }) && !F.passe(k("a"), { genres: ["Comedy"], sortie: "", duree: "" }));
  assert.ok(Math.abs(F.score(9, 25000) - 8) < 1e-9);
});
