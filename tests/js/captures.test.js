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
test("jeux absents de Dig : même filtre que le robot", () => {
  const { evoqueMineurs: f } = require("../../dev.js");
  for (const [t, x] of [[["Loli Heroine"], ""], [["High School Student Heroine"], ""], [["Student Protagonist"], ""], [[], "a teenage girl"], [["Straight Shotacon"], ""]]) assert.equal(f(t, x), true, t + x);
  for (const [t, x] of [[["Heroine with Small Breasts (Non-Loli)"], ""], [["College Student Heroine", "Student Protagonist"], ""], [["Heroine with Children"], "childhood friend"], [["Fantasy"], "A city run by a corporation"]]) assert.equal(f(t, x), false, t + x);
  for (let i = 0; i < 2; i++) assert.equal(f([], "not for minors"), false);   // motif global : pas de mémoire d'un appel à l'autre
  assert.deepEqual(C.ajoutes({ "jeu:v:v1": { jeu: 1, id: "v:v1" }, a: { g: "v:v1" }, "jeu:v:v2": null }).map(e => e.id), ["v:v1"]);
});
test("ordre choisi à la main, nouvelles à la fin ; GIF et WebP animé reconnus", () => {
  const l = [{ id: "a" }, { id: "b" }, { id: "c" }], e = { a: { g: "j", d: 1 }, b: { g: "j", d: 2 }, c: { g: "j", d: 3 }, n: { g: "j", d: 0 } };
  for (const [i, o] of C.ranger(l, "c", 0)) e[i].o = o; assert.deepEqual(C.parJeu(e, []).get("j").map(c => c.id), ["c", "a", "b", "n"]);
  assert.deepEqual(C.ranger(C.parJeu(e, []).get("j").slice(0, 3), "a", 1), []); assert.deepEqual(C.ranger(l, "a", 99).map(x => x[0]), ["b", "c", "a"]);
  const o = t => Uint8Array.from(t, x => x.charCodeAt(0)); assert.equal(C.anime(o("GIF89a...")), true); assert.equal(C.anime(o("RIFF0000WEBPVP8X0000000000ANIM")), true); assert.equal(C.anime(o("RIFF0000WEBPVP8 ")), false); assert.equal(C.anime(o("\x89PNG")), false);
});
test("fichier WebM bien formé ; place utilisée", () => {
  const w = require("../../gifvideo.js").webm([{ t: 0, cle: true, o: Uint8Array.of(1) }, { t: 100, cle: false, o: Uint8Array.of(2) }, { t: 40000, cle: false, o: Uint8Array.of(3) }], { l: 640, h: 360, codec: "V_VP9", duree: 40100 }), h = Buffer.from(w).toString("hex");
  assert.ok(h.startsWith("1a45dfa3")); assert.equal(h.split("1f43b675").length - 1, 2, "nouvelle grappe après 30 s"); assert.equal(h.split("a301").length - 1 >= 3, true);
  assert.equal(C.place({ a: { g: "j", z: 5 }, b: { g: "j" }, c: null, "jeu:x": { jeu: 1 } }), 100005);
});
test("ajouter un jeu Steam 18+ à ses captures, même pas encore sorti ; même filtre que VNDB", () => {
  globalThis.Dev = require("../../dev.js");
  const l = [{ id: "s1", title: "Operation Lovecraft: Fallen Doll", tags: ["hentai"], texte: "Command glamorous investigators", avenir: true }, { id: "s1", title: "Operation Lovecraft: Fallen Doll" }, { id: "s2", title: "Fallen School Doll", tags: [] }, { id: "s3", title: "Fallen Doll 2", texte: "a high school story" }, { id: "t:x", title: "Fallen doll x" }];
  const r = C.surSteam("fallen doll", l); assert.deepEqual(r.l.map(x => x.id), ["s1"]); assert.equal(r.l[0].d, "pas encore sorti"); assert.equal(r.ecartes, 1);
  assert.deepEqual(C.surSteam("operation lovecraft", l, ["Operation Lovecraft Fallen Doll"]).l, [], "refusé par VNDB : refusé ici");
});
test("ajout à la main : seulement le nom, jamais un titre écarté ni un doublon", () => {
  globalThis.Dev = require("../../dev.js"); const r = { exact: false, ecartes: 0, refuses: [] };
  assert.deepEqual(C.aLaMain(" Mon Jeu Obscur ", r, ["Autre"]), { id: "x:monjeuobscur", t: "Mon Jeu Obscur", img: null });
  assert.equal(C.aLaMain("Mon jeu obscur", r, ["Mon Jeu : Obscur"]), null); assert.equal(C.aLaMain("Dohna Dohna", { ...r, exact: true }, []), null);
  assert.equal(C.aLaMain("Abc", { ...r, ecartes: 1, refuses: ["ABC"] }, []), null); assert.equal(C.aLaMain("Schoolgirl X", r, []), null);
  assert.notEqual(C.aLaMain("夜の館", r, []).id, C.aLaMain("森の館", r, []).id); assert.equal(C.aLaMain("夜の館", { ...r, ecartes: 1 }, []), null);
});
