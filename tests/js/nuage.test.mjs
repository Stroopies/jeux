// node --test tests/js/*.test.* : fusion de la synchro, sans réseau
import test from "node:test";
import assert from "node:assert";
import { fusionner } from "../../nuage.js";

test("la modification la plus récente gagne, jeu par jeu", () => {
  const a = { jeux: { s1: { statut: "envie", maj: 10 }, s2: { statut: "fini", note: 8, maj: 30 } }, reglages: { adultes: "tous", maj: 5 } };
  const b = { jeux: { s1: { statut: "encours", maj: 20 }, s2: { statut: "fini", note: 6, maj: 25 }, s3: { supprime: true, maj: 1 } }, reglages: { adultes: "masquer", maj: 9 } };
  const f = fusionner(a, b);
  assert.equal(f.jeux.s1.statut, "encours");
  assert.equal(f.jeux.s2.note, 8);
  assert.ok(f.jeux.s3.supprime);
  assert.equal(f.reglages.adultes, "masquer");
});

test("fusion avec un nuage vide garde tout le local", () => {
  const a = { jeux: { s1: { statut: "envie", maj: 1 } }, reglages: {} };
  assert.deepEqual(fusionner(a, { jeux: {}, reglages: {} }).jeux, a.jeux);
});
