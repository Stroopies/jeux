const test = require("node:test"), assert = require("node:assert");
const V = require("../../dev.js");
test("versions : 0.10 après 0.9, lettres, saisons ; pas comparables = null", () => {
  for (const [a, b] of [["0.10", "0.9"], ["v0.10.0", "0.6.0"], ["38.2", "30b"], ["0.5.2.d", "0.5.2"], ["0.11.4.g", "0.5.2.d"], ["S3", "s2"], ["1.05", "0.51"], ["0.5b", "0.5a"]]) { assert.ok(V.comparer(a, b) > 0, `${a} > ${b}`); assert.ok(V.comparer(b, a) < 0, `${b} < ${a}`); }
  assert.equal(V.comparer("0.5", "0.5.0"), 0); assert.equal(V.comparer("S3", "0.4"), null); assert.ok(V.comparer("Terminé", "1.0") > 0); assert.ok(V.comparer("1.0", "Finished") < 0); assert.equal(V.comparer("Terminé", "Finished"), null);
});
const k = o => ({ id: "v:v1", t: "Mon Jeu", cr: "Studio", al: ["i:studio/mon-jeu"], pa: "studio", v: 50, n: 7, ver: "0.10", vd: "2026-04-04", ...o });
test("nouvelle version signalée, la plus haute des sources l'emporte", () => {
  const f = (e, r = {}, c = {}) => V.fusion([k(c)], { "v:v1": { s: "suivi", ...e } }, { versions: { "v:v1": r } })[0];
  assert.equal(f({ vj: "0.9" }).neuf, "version"); assert.equal(f({ vj: "0.10" }).neuf, ""); assert.equal(f({}).neuf, "");
  assert.equal(f({ vj: "0.10" }, { ver: "0.11", vd: "2026-05-01" }).v[0], "0.11"); assert.equal(f({ vj: "0.12", vm: "0.12" }).v[0], "0.12");
  assert.equal(f({ vjd: "2026-05-01" }, { maj: "2026-06-01" }, { ver: null }).neuf, "maj"); assert.equal(f({ vjd: "2026-07-01" }, { maj: "2026-06-01" }, { ver: null }).neuf, "");
});
test("un suivi retrouve sa fiche par lien itch.io ou par titre ; les titres écartés par le robot ne s'affichent jamais", () => {
  assert.equal(V.fusion([k()], { "i:studio/mon-jeu": { s: "suivi", n: 8 } }, null)[0].e.n, 8);
  const l = V.fusion([k()], { "x:monjeu": { s: "suivi", t: "Mon jeu !" } }, null); assert.equal(l.length, 1); assert.equal(l[0].cle, "x:monjeu");
  assert.equal(V.fusion([], { "x:autre": { s: "suivi", t: "Autre" } }, { exclus: ["x:autre"] }).length, 0);
});
test("jeu connu seulement de Steam : image, lien, version des annonces ; une date tapée comme version reste une date", () => {
  const f = (e, r) => V.fusion([], { "x:a": { s: "suivi", t: "A", ...e } }, { versions: { "x:a": r } })[0];
  const a = f({ vj: "0.8.6", vm: "0.8.9" }, { st: 5, img: "https://i", ver2: "0.9.1", vd2: "2026-11-01" }); assert.equal(a.v[0], "0.9.1"); assert.equal(a.neuf, "version"); assert.equal(a.k.st, 5); assert.equal(a.k.img, "https://i");
  const d = { vj: "11 juillet 2024", vm: "11 juillet 2024" }; assert.equal(f(d, { maj: "2026-01-01" }).neuf, "maj"); assert.equal(f(d, { maj: "2024-01-01" }).neuf, ""); assert.equal(f(d, { ver2: "1.5", vd2: "2025-01-01" }).neuf, "version");
});
test("À jouer : les jeux choisis, suivis ou non, jamais « pas pour moi » ; nouvelle version d'abord", () => {
  const e = (t, o) => ({ s: "suivi", t, aj: true, ...o }), xs = V.fusion([], { "x:a": e("A", { vj: "1.0", vm: "1.0" }), "x:b": e("B", { vj: "1.0", vm: "2.0" }), "x:c": e("C", { aj: null }), "x:d": e("D", { s: null }), "x:e": e("E", { s: "non" }) }, null);
  assert.deepEqual(V.aJouer(xs).map(x => x.titre), ["B", "A", "D"]);
});
test("itch.io par popularité, Patreon par votes, créateurs regroupés", () => {
  const xs = V.fusion([k(), k({ id: "v:v2", t: "B", al: [], v: 90, st: 12 }), { id: "i:a/c", t: "C", p: 2, g: ["Action"] }, { id: "i:a/d", t: "D", p: 1 }], {}, null);
  assert.deepEqual(V.selection(xs, "itch", "p").map(x => x.titre), ["D", "C"]); assert.deepEqual(V.selection(xs, "itch", "p", { genre: "Action" }).map(x => x.titre), ["C"]);
  assert.deepEqual(V.selection(xs, "patreon", "p").map(x => x.titre), ["B", "Mon Jeu"]); assert.equal(V.selection(xs, "patreon", "p", { sansSteam: true }).length, 1);
  const note = V.fusion([k()], { "v:v1": { n: 8 } }, null); assert.equal(V.selection(note, "patreon", "p").length, 0); assert.equal(V.selection(note, "patreon", "p", { q: "mon jeu" }).length, 1);   // noté : seulement par la recherche
  assert.equal(V.createurs(xs)[0].votes, 140); assert.deepEqual(V.jeuxDe(xs, new Set(["studio"])).map(x => x.titre), ["B", "Mon Jeu"]);
});
