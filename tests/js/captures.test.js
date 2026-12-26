const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../../captures.js");
test("une capture suit son jeu quand il est relié à Steam ou change de fiche", () => {
  const xs = [{ id: "v:1", cle: "x:a", j: "s42" }, { id: "i:b", cle: "i:b", j: null }];
  const p = C.parJeu({ a: { g: "x:a", d: 2 }, b: { g: "s42", d: 1 }, c: { g: "i:b", d: 1 }, d: null, e: { t: "sans jeu" } }, xs);
  assert.deepEqual([...p.keys()].sort(), ["i:b", "s42"]); assert.deepEqual(p.get("s42").map(c => c.id), ["b", "a"]);
});
test("jeux proposés : joués ou suivis, jamais les écartés ; mieux notés d'abord", () => {
  assert.equal(C.joue({ e: { s: "suivi" }, n: null }), true); assert.equal(C.joue({ e: {}, n: 7 }), true); assert.equal(C.joue({ e: {}, n: null }), false); assert.equal(C.joue({ e: { s: "non" }, n: 7 }), false);
  assert.deepEqual(C.trier([{ titre: "B", n: 8 }, { titre: "A", n: null }, { titre: "C", n: 9 }, { titre: "A2", n: 8 }]).map(x => x.titre), ["C", "A2", "B", "A"]);
});
