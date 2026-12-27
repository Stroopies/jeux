const test = require("node:test"), assert = require("node:assert");
const M = require("../../mangas.js");
const k = (id, o = {}) => ({ id, t: id, a: 2020, ty: "manga", g: ["Action"], n: 8, v: 20000, c: 7.8, et: "cours", ...o });

test("fusion : lien, chapitre du sheet, puis action de l'appli prioritaire", () => {
  const liste = [{ cle: "a", t: "A", s: "encours", ch: 100, n: 9 }, { cle: "b", t: "B", s: "arret" }, { cle: "z", t: "Zut", s: "encours", ch: 7 }];
  const robot = { fiches: [{ cle: "a", confiance: "sur", id: "m:1" }, { cle: "b", confiance: "sur", id: "m:2" }, { cle: "z", confiance: "doute", id: "m:3", autres: [] }] };
  const m = new Map(M.fusion(liste, robot, { "m:1": { ch: 120, titre: "A" } }, [k("m:1", { dc: 130 }), k("m:2"), k("m:3"), k("m:4")]).map(x => [x.id, x]));
  assert.ok(m.get("m:1").ch === 120 && m.get("m:1").n === 9 && m.get("m:1").lu && M.retard(m.get("m:1")) === 10);
  assert.ok(m.get("m:2").s === "arret" && m.get("c:z").doute.length === 1 && m.get("c:z").ch === 7 && !m.get("m:4").lu);
});
test("à rattraper : 20 chapitres, ou moins si l'œuvre est terminée", () => {
  const x = (ch, o, s = "encours") => M.aRattraper({ s, ch, k: k("m:1", o) });
  assert.deepEqual([x(100, { dc: 119 }), x(100, { dc: 120 }), x(100, { dc: 103, et: "fini" }), x(100, { dc: 90 }), x(100, {}), x(undefined, { dc: 90 }), x(1, { dc: 90 }, "pause")], [false, true, true, false, false, false, false]);
});
test("populaires : chapitre sorti dans la période, ses titres compris", () => {
  const il = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10), xs = [[k("m:1", { w: 3, de: il(5) })], [k("m:2", { w: 2, de: il(60) }), "envie"], [k("m:3", { w: 1 })]].map(([k, s = null]) => ({ id: k.id, s, k }));
  assert.deepEqual([31, 92, 0].map(j => M.selection(xs, "populaires", false, j).map(x => x.id)), [["m:1"], ["m:1", "m:2"], ["m:1", "m:2", "m:3"]]);
  assert.equal(M.selection(xs.slice(2), "populaires", false, 31).length, 1);   // dates pas encore lues : rien n'est caché
});
test("fiche en direct de MangaBaka : mêmes champs que le robot, note MyAnimeList gardée", () => {
  const d = { id: 128, type: "oel", status: "releasing", total_chapters: "134", year: 2022, rating: 83.3, genres: null, tags_v2: [{ name: "School Life", weight: "core", is_genre: true }, { name: "Cats", weight: "incidental" }], description: "Texte.", source: { anime_planet: { rating: 4.4 } }, canonical_url: "https://mangabaka.org/oel/128/x", authors: ["Li"] };
  const x = M.depuisMB(d, { id: "b:128", t: "Hand", src: "b", n: 8, c: 8 });
  assert.deepEqual([x.dc, x.et, x.ty, x.ap, x.g, x.th, x.n, x.t], [134, "cours", "autre", 4.4, ["School"], ["school life", "@Li"], 8.33, "Hand"]);
  assert.equal(M.depuisMB(d, { id: "m:1", n: 7.5, c: 7.4 }).c, 7.4);
});
test("18+ : séparés, écartés ou reliés selon le robot, meilleurs à partir de 7,2", () => {
  const liste = [{ cle: "x-a", t: "A", s: "encours", ch: 3, x: 1, hl: "2+" }, { cle: "x-b", t: "B", s: "fini", x: 1 }, { cle: "x-c", t: "C", s: "fini", x: 1 }];
  const robot = { fiches: [{ cle: "x-a", confiance: "sur", id: "b:1" }, { cle: "x-b", confiance: "exclu", id: null }, { cle: "x-c", confiance: "introuvable", id: null }] };
  const m = M.fusion(liste, robot, {}, [k("b:1", { x: 1, src: "b", c: 7.3 }), k("b:2", { x: 1, src: "b", c: 7 }), k("m:1")]);
  assert.deepEqual(m.map(x => [x.id, M.adulte(x), x.hl]), [["b:1", true, "2+"], ["c:x-c", true, undefined], ["b:2", true, undefined], ["m:1", false, undefined]]);
  assert.deepEqual(M.selection(m, "meilleurs").map(x => x.id).sort(), ["b:1", "m:1"]);
});
test("genres masqués", () => {
  assert.ok(M.masque(k("a", { g: ["Drama", "Boys Love"] })) && !M.masque(k("a")) && M.masque(k("a"), ["Action"]) && !M.masque({ id: "x" }));
});
test("numérotation différente : rien à lire, puis compté à partir du décalage", () => {
  const x = o => M.retard({ s: "encours", ch: 598, k: k("m:1", { dc: 235 }), ...o });
  assert.deepEqual([x({}), x({ dec: 363 }), x({ dec: 363, k: k("m:1", { dc: 260 }) })], [0, 0, 25]);
});
test("sélections : populaires strict, meilleurs avec ses titres, nouveautés plus souples", () => {
  const xs = [[k("m:1", { w: 10 })], [k("m:2", { w: 20, c: 6 }), "envie"], [k("m:3", { c: 7.1, n: 7.2, v: 400 })], [k("u:4", { c: 9, src: "b" })], [k("m:5", { w: 30 }), "non"]].map(([k, s = null]) => ({ id: k.id, s, k }));
  assert.deepEqual([M.selection(xs, "populaires"), M.selection(xs, "meilleurs"), M.selection(xs, "meilleurs", true)].map(l => l.map(x => x.id).sort()), [["m:1", "m:2"], ["m:1", "m:2"], ["m:1", "m:2", "m:3", "u:4"]]);
  assert.ok(M.passe(k("a", { et: "fini" }), { genres: ["Action"], sortie: "2020", etat: "fini" }) && !M.passe(k("a"), { genres: [], sortie: "", etat: "fini" }));
});
test("recherche : titres alternatifs, titre exact d'abord", () => {
  const t = (q, l, a) => M.trouver(q, l, a);
  assert.deepEqual(t("seul au monde", ["Solo", "Na Honja"], "Autre|Seul au Monde"), { r: 3, t2: "Seul au Monde" });
  assert.deepEqual(t("solo", ["Solo"], "Solo Max"), { r: 3, t2: "" });
  assert.equal(t("ecole demons", ["X"], "Iruma à l’école des démons").r, 1);
  assert.equal(t("nahonja", ["Solo", "Na Honja"]).r, 3); assert.equal(t("rien", ["Solo"], "Autre").r, 0); assert.equal(t("  ", ["Solo"]).r, 0);
});
test("chapitres préférés : notation du sheet lue, ajout, + et retrait", () => {
  assert.deepEqual(M.lireFav("23,68,84").map(f => f.n), [23, 68, 84]); assert.deepEqual(M.lireFav("8, 11+"), [{ n: 8, p: false }, { n: 11, p: true }]); assert.deepEqual(M.lireFav(undefined), []);
  assert.equal(M.mettreFav("1+,9", 4, true), "1+, 4+, 9"); assert.equal(M.mettreFav("1+, 9", 9, true), "1+, 9+"); assert.equal(M.mettreFav("", 7, false), "7"); assert.equal(M.oterFav("6", 6), "");
  const x = M.fusion([{ cle: "x-a", t: "A", s: "encours", x: 1, hl: "6" }], { fiches: [] }, { "c:x-a": { hl: "", titre: "A" } }, []); assert.equal(x[0].hl, "");   // tout retiré : le sheet ne revient pas
});
test("lien d'un chapitre préféré : adresse vérifiée, suit le chapitre corrigé, retiré avec lui", () => {
  assert.equal(M.lireLien(" https://a.com/ch-1?x=2 "), "https://a.com/ch-1?x=2"); assert.equal(M.lireLien("a.com/ch-1"), "https://a.com/ch-1"); assert.equal(M.lireLien(""), "");
  for (const t of ["javascript:alert(1)", "data:text/html,x", "bonjour", "a b"]) assert.equal(M.lireLien(t), null);
  assert.deepEqual(M.mettreLien({ 8: "u", 9: "v" }, 8, 12, "u"), { 12: "u", 9: "v" }); assert.deepEqual(M.mettreLien({ 8: "u" }, 8), {}); assert.deepEqual(M.mettreLien(undefined, 8, 8, "u"), { 8: "u" });
});
test("un seul lien suffit : ajusté pour les autres chapitres préférés", () => {
  const u = "https://toonily.com/serie/log-in-to-lust-a-land-ed891d86/chapter-23/", b = "https://toonily.com/serie/log-in-to-lust-a-land-ed891d86/chapter-";
  assert.equal(M.lienPour(u, 23, 4), b + "4/"); assert.equal(M.lienPour(u, 23, 8.5), b + "8-5/"); assert.equal(M.lienPour(b + "8-5/", 8.5, 9), b + "9/"); assert.equal(M.lienPour(b + "8-5/", 5, 9), null);
  assert.equal(M.lienPour("https://a.com/x/ch-003?s=2", 3, 12), "https://a.com/x/ch-012?s=2"); assert.equal(M.lienPour("https://a.com/tome-2-23", 23, 24), "https://a.com/tome-2-24"); assert.equal(M.lienPour("https://a.com/v?title_no=7&episode_no=23", 23, 24), "https://a.com/v?title_no=7&episode_no=24");
  for (const [l, n] of [["https://a.com/v?id=23", 23], ["https://a.com/chapter-23-fin", 23], ["https://a.com/chapter-23/", 17], ["https://a.com/lire/abc", 3], ["https://a23", 23]]) assert.equal(M.lienPour(l, n, 5), null, l);
  assert.equal(M.lienFav({ 4: b + "4/", 17: "https://b.com/autre" }, 17), "https://b.com/autre"); assert.equal(M.lienFav({ 4: b + "4/", 17: "https://b.com/autre" }, 18), b + "18/"); assert.equal(M.lienFav(undefined, 3), "");
  assert.deepEqual(M.retirerLien({ 4: "u" }, 4), { 4: "u" }); assert.deepEqual(M.retirerLien({ 4: "u", 5: "v" }, 4), { 5: "v" });
});
