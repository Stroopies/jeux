const test = require("node:test"), assert = require("node:assert");
const L = require("../../livres.js");
const tm = [[1, "Un", "2001-01-01", 9, 1000], [2, "Deux", "2002-01-01", 8, 500], [3, "Trois", "2999-01-01", 0, 0]];
const k = o => ({ id: "s:1", t: "Saga", tm, dc: 2, c: 8.5, n: 8.6, v: 1500, et: "cours", w: 5, de: "2002-01-01", g: ["Fantasy"], ...o });

test("crc32 : même calcul que le robot", () => { assert.equal(L.crc32("123456789"), 0xCBF43926); });
test("alias : un livre seul devenu série garde sa note", () => {
  const [x] = L.fusion({ "l:9": { s: "fini", n: 8, titre: "Un", maj: 1 } }, [k()], { "l:9": "s:1" });
  assert.equal(x.id, "s:1"); assert.equal(x.n, 8); assert.equal(x.lu, true); assert.equal(x.titre, "Saga");
  assert.equal(L.fusion({ "l:9": { s: "fini", maj: 1 }, "s:1": { s: "arret", maj: 2 } }, [k()], { "l:9": "s:1" })[0].s, "arret");
});
test("série commencée : score du tome suivant, jamais d'un tome à paraître", () => {
  const f = ch => L.fusion({ "s:1": { s: "encours", ch, titre: "Saga" } }, [k()])[0];
  assert.equal(f(1).k.nr, 8); assert.equal(f(1).k.ct, 8.5); assert.equal(L.retard(f(1)), 1); assert.ok(L.aRattraper(f(1)));
  assert.equal(f(2).k.nr, undefined); assert.ok(!L.aRattraper(f(2))); assert.ok(!L.aRattraper(f(0)));
});
test("Populaires strict sur la date, Meilleurs garde ses titres à lire", () => {
  const j = new Date(Date.now() - 864e5 * 30).toISOString().slice(0, 10), xs = L.fusion({ "l:2": { s: "envie", titre: "Vieux" } }, [k({ id: "l:1", de: j, b: 1 }), k({ id: "l:2", de: "1950-01-01" }), k({ id: "l:3", de: "1950-01-01" })]);
  assert.deepEqual(L.selection(xs, "populaires", 92).map(x => x.id), ["l:1"]); assert.equal(L.selection(xs, "populaires").length, 3); assert.deepEqual(L.selection(xs, "meilleurs").map(x => x.id).sort(), ["l:1", "l:2"]);
});
