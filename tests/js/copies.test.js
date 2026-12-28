const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../../copies.js");
test("noms de fichiers acceptés par Windows, identifiant retrouvé", () => {
  const e = { g: "j", titre: "Jeu : l'été / 2?", t: 'Un "mot" [a]', d: new Date(2026, 11, 28, 10).getTime() }, n = C.nom("abc12", e, Uint8Array.of(0x1a));
  assert.equal(n, "2026-12-28 Un mot a [abc12].webm"); assert.equal(C.idDe(n), "abc12"); assert.equal(C.jeu(e), "Jeu l'été 2"); assert.equal(C.jeu({ titre: "???" }), "Sans titre"); assert.equal(C.jeu({ titre: "CON" }), "CON _"); assert.equal(C.jeu({ titre: "Fin..." }), "Fin");
  assert.equal(C.idDe("dig-captures.json"), undefined);
});
test("à copier : les plus récentes d'abord ; rien n'est jeté si la liste est vide", () => {
  const etat = { a: { g: "j", d: 1 }, b: { g: "j", d: 3 }, c: { g: "j", d: 2 }, x: null, "jeu:y": { jeu: 1 } };
  assert.deepEqual(C.manquantes(etat, new Set(["c"])), ["b", "a"]); assert.deepEqual(C.enTrop(etat, new Set(["a", "x", "z"])), ["x", "z"]); assert.deepEqual(C.enTrop({}, new Set(["a"])), []);
});
