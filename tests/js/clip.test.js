const test = require("node:test"), assert = require("node:assert/strict");
const C = require("../../clip.js");
// Images d'essai : un point lumineux qui tourne (période en images), plus un léger bruit
const image = (a, bruit = 0) => { const o = new Uint8Array(C.PX); for (let y = 0; y < 18; y++) for (let x = 0; x < 32; x++) { const d = Math.hypot(x - 16 - 9 * Math.cos(a), y - 9 - 6 * Math.sin(a)), v = 60 + 180 * Math.exp(-d * d / 6); for (let c = 0; c < 3; c++) o[(y * 32 + x) * 3 + c] = v + ((x * 7 + y * 13 + bruit * 31) % 5); } return o; };
test("boucle naturelle : la période est retrouvée à l'image près, dans le même sens", () => {
  const sig = Array.from({ length: 200 }, (_, k) => image(2 * Math.PI * k / 48, k)), l = C.boucles(sig, 30);
  assert.equal((l[0].j - l[0].i) % 48, 0); assert.equal(C.juger(l[0].pas), "invisible");
  // va-et-vient : même pose mais mouvement inverse ne compte pas comme une boucle
  const pend = Array.from({ length: 200 }, (_, k) => image(Math.sin(2 * Math.PI * k / 60))), p = C.boucles(pend, 30)[0]; assert.equal((p.j - p.i) % 60, 0);
});
test("mouvement qui ne revient jamais : fondu annoncé ; image figée écartée ; passage trop court", () => {
  const sig = Array.from({ length: 90 }, (_, k) => image(k / 90 * 5)), s = C.boucles(sig, 30)[0]; assert.equal(C.juger(s.pas), "fondu"); assert.ok(s.j - s.i > 60, "le passage reste long");
  assert.ok(C.boucles(sig, 30, { libre: 15 })[0].i >= 15, "le fondu garde des images avant le début");
  const fige = Array.from({ length: 180 }, (_, k) => image(k < 70 ? 0 : 2 * Math.PI * (k - 70) / 50)), b = C.boucles(fige, 30)[0]; assert.ok(b.j > 110, "pas la partie figée");
  assert.deepEqual(C.boucles(sig.slice(0, 20), 30), []);
});
test("images écrites : coupe, fondu vers ce qui précède, aller-retour sans image doublée", () => {
  assert.deepEqual(C.plan("", 10, 14).map(x => x.t), [10, 11, 12, 13]);
  const f = C.plan("", 10, 20, 3); assert.equal(f.length, 10); assert.deepEqual(f.slice(-3).map(x => x.b), [7, 8, 9]); assert.ok(f[9].a > f[8].a && f[9].a < 1); assert.equal(f[6].b, undefined);
  assert.equal(C.plan("", 0, 10, 3).some(x => x.b != null), false, "rien avant le début : pas de fondu");
  assert.deepEqual(C.plan("retour", 5, 9).map(x => x.t), [5, 6, 7, 8, 7, 6]);
});
