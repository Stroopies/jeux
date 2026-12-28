const test = require("node:test"), assert = require("node:assert");
const S = require("../../series.js");
const fiche = (id, titre) => ({ id, titre, annee: 2020, note: 8, votes: 5000, genres: [] });
const robot = { fiches: [
  { cle: "a", confiance: "sur", serie: fiche("t1", "A"), dates: { saisons: 3, derniere: "2026-01-01" } },
  { cle: "b", confiance: "doute", serie: fiche("t2", "B"), autres: [fiche("t3", "B")] },
  { cle: "c", confiance: "sur", serie: fiche("t4", "C"), dates: { saisons: 2, suite: { saison: 3, date: "2027-02-01" } } }] };
const cat = [{ id: "t9", t: "Neuve", a: 2026, g: ["Drama"], n: 8.9, v: 4000, c: 7.84, d: "2026-06-01", w: 5, sa: 1 }, { id: "t1", t: "A", a: 2020, g: ["Crime"], n: 8.1, v: 67000, c: 8.02, d: "2020-01-01", w: 9, sa: 5 }];
const liste = [{ cle: "a", t: "A", s: "fini", n: 9, sa: 3 }, { cle: "b", t: "B", s: "repere" }, { cle: "c", t: "C", s: "fini", n: 7 }, { cle: "d", t: "D", s: "fini", sa: 2, d: "2027" }];

test("fusion : import, robot et actions", () => {
  const xs = S.fusion(liste, robot, { t9: { s: "envie", titre: "Neuve" } }, cat), p = id => xs.find(x => x.id === id);
  assert.equal(xs.length, 4);   // « repéré » du sheet, non relié : oublié
  assert.equal(p("t1").vu, 2);
  assert.equal(p("c:b"), undefined);
  assert.equal(S.fusion([{ cle: "b", t: "B", s: "fini" }], robot, {}, [])[0].doute.length, 2);
  for (const s of ["envie", "repere"]) {   // le sheet ne met rien « à voir », seul un clic dans l'appli le fait
    const f = etat => S.fusion([{ cle: "a", t: "A", s }], robot, etat, cat).find(x => x.id === "t1").s;
    assert.deepEqual([f({}), f({ t1: { s: "envie", titre: "A" } })], [null, "envie"]);
  }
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
test("sélections et filtres", () => {
  const xs = S.fusion([], { fiches: [] }, {}, cat), ids = v => S.selection(xs, v, "2026-12-22").map(x => x.id);
  assert.deepEqual(ids("populaires"), ["t1", "t9"]);
  assert.deepEqual(ids("meilleures"), ["t1", "t9"]);
  assert.deepEqual(ids("nouvelles"), ["t9"]);
  assert.ok(S.score(8.1, 67000) > S.score(8.9, 4000));
  assert.ok(S.passe(cat[1], { genres: ["Crime"], sortie: "2020", longueur: "4" }) && !S.passe(cat[0], { genres: ["Crime"], sortie: "", longueur: "" }));
});
test("goûts communs : proche d'un titre aimé, même d'un autre média ; sans thèmes = public seul ; sa propre note ignorée ; rien sous 20 notes", () => {
  const Sc = require("../../scoring.js"), { Gouts: Go } = S;
  const x = (id, th, n, c = 8) => ({ id, titre: id, s: n ? "fini" : null, n, k: { c, v: 50000, th } });
  const xs = Array.from({ length: 30 }, (_, i) => x("n" + i, i % 2 ? ["Drug trafficking", "@Vince Gilligan"] : ["Space opera", "@Autre"], i % 2 ? 9 : 6, 7.8 + (i % 5) / 10));
  const A = x("a", ["Drug trafficking"], null), B = x("b", ["Space opera"], null), C = x("c", undefined, null, 8.6), G = Go.apprendre({ serie: [...xs, A, B, C] }, Sc), p = y => Go.prevoir(y, G, "serie");
  assert.ok(p(A).prevu > p(B).prevu + 0.5 && p(A).part > 0.5);
  assert.ok(p(C).part === 0 && p(C).prevu === p(C).public && p(C).prevu > G.m.base);
  assert.ok(!p(xs[1]).a.plus.some(v => v.title === "n1"));
  const pr = p(x("r", ["Drug trafficking", "@Vince Gilligan"], null, 5.5));
  assert.ok(pr.prevu < 5 && pr.malus < 0);
  assert.equal(Go.etiquettes({ th: ["Works about cooking", "@Christopher Storer"] }).join(), "works about cooking,@christopher storer,·cooking");
  // Un film profite des notes de séries ; son public se juge parmi les films déjà vus ; aucun film vu = pas de prévision
  const films = Array.from({ length: 6 }, (_, i) => x("f" + i, ["Comédie"], 7, 7 + i / 10)), F = x("fa", ["Drug trafficking"], null, 7.2), G2 = Go.apprendre({ serie: xs, film: [...films, F] }, Sc);
  assert.ok(Go.prevoir(F, G2, "film").gouts > G2.m.base + 0.3 && G2.media.get("f0") === "film");
  assert.equal(Go.prevoir(F, G2, "anime"), null);
  assert.equal(Go.apprendre({ serie: xs.slice(0, 10) }, Sc), null);
  assert.equal(Go.prevoir(xs[0], null, "serie"), null);
});
test("populaires : période du dernier épisode", () => {
  const x = (id, de, w) => ({ id, k: { w, c: 8, de, g: [] } }), xs = [x("a", "2026-12-20", 5), x("b", "2026-11-10", 9), x("c", undefined, 20)];
  const ids = j => S.selection(xs, "populaires", "2026-12-22", j).map(y => y.id);
  assert.deepEqual(ids(31), ["a"]); assert.deepEqual(ids(92), ["b", "a"]); assert.deepEqual(ids(0), ["c", "b", "a"]);
});

test("animés : même module, réglages propres ; un dessin animé n'apparaît plus dans les séries", () => {
  const A = S.Animes, k = (id, g, o = {}) => ({ id, t: id, a: 2020, g, n: 8, v: 9000, c: 7.8, w: 10, de: "2026-12-20", ...o });
  const cat = [k("ttA", ["Animation"]), k("ttD", ["Drama"])];
  assert.deepEqual([S.fusion([], {}, {}, cat).map(x => x.id), A.fusion([], {}, {}, cat).map(x => x.id)], [["ttD"], ["ttA"]]);
  assert.ok(Math.abs(A.score(9, 2000) - 8) < 1e-9 && Math.abs(S.score(9, 5000) - 8) < 1e-9);
});

test("animés : saisons et films sur une fiche, score de ce qu'il reste à voir, étape suivante", () => {
  const A = S.Animes, e = (id, type, saison, date, note, apart = 0) => [id, "e" + id, type, saison, null, date, note, 1e6, "1/1.jpg", 12, apart];
  const se = [e(1, "s", 1, "2020-10-03", 8.5), e(2, "f", null, "2021-12-24", 8.4), e(9, "f", null, "2022-02-01", 5, 1), e(3, "s", 2, "2023-07-06", 8.7), e(4, "s", 3, "2026-01-08", 8), e(5, "s", 4, "2099-04", null)];
  const kk = { id: "ttJ", t: "J", g: ["Animation"], n: 8, v: 9000, c: 7, se }, f = etat => A.fusion([], {}, { ttJ: { titre: "J", ...etat } }, [kk])[0];
  const proche = (a, b) => assert.ok(Math.abs(a - b) < 0.02, `${a} ${b}`);
  const neuf = f({}), s1 = f({ s: "fini", vu: 1 });
  proche(neuf.k.mn, (8.5 + 8.4 / 2 + 8.7 / 4 + 8 / 8) / (1 + 1 / 2 + 1 / 4 + 1 / 8));
  proche(s1.k.mn, (8.4 + 8.7 / 2 + 8 / 4) / (1 + 1 / 2 + 1 / 4));         // saison 1 vue : film, puis saisons 2 et 3 ; l'histoire à part ne compte pas
  assert.deepEqual([A.suite(s1).type, A.suite(s1).etape[0], A.suite(s1).reste], ["sortie", 2, 3]);
  assert.equal(A.suite(f({ s: "fini", vu: 1, vm: 2 })).etape[0], 3);       // film vu : la saison 2 suit
  const tout = f({ s: "fini", vu: 3 });
  assert.deepEqual([A.suite(tout).type, A.suite(tout).etape[0]], ["annoncee", 5]);
  proche(tout.k.c, tout.k.ct);
  assert.ok(A.rangVu(f({ s: "encours", vu: 0, vm: 0 })) === -1 && A.suite(f({ s: "envie" })) === null);
});

test("dessins animés pour enfants : cachés sans perdre ceux que les adultes regardent", () => {
  const k = (t, th, n, v, g = [], o = {}) => ({ id: t, t, th, n, v, g: ["Animation", ...g], l: "English", ...o });
  const l = [k("Avatar", ["american children's animated action"], 9.3, 464000), k("Avatar: Seven Havens", ["american children's"], 7.6, 900), k("Rick and Morty", ["american adult animated", "children's"], 9, 700000), k("Bluey", ["preschool education"], 9.2, 50000, ["Family"]),
    k("The Loud House", ["american children's comedy"], 6.9, 11000), k("SpongeBob", ["children's"], 8.2, 130000, ["Family"]), k("Kipo", ["teen animated", "children's"], 8.3, 9000), k("Shin", ["children's"], 7, 900, ["Family"], { l: "Japanese" }),
    k("Planète", [], 8.5, 60000, ["Family", "Documentary"]), k("Arcane", ["adult animated"], 9, 400000), k("Tom and Jerry", [], 8.6, 90000, ["Family"]), k("Thomas: le train", ["preschool education"], 6, 900)];
  assert.deepEqual([...S.Animes.pourEnfants(l)].sort(), ["Bluey", "SpongeBob", "The Loud House", "Thomas: le train", "Tom and Jerry"]);
});

test("séries : la note vient des saisons qui restent à voir", () => {
  const kk = { id: "ttS", t: "S", g: ["Drama"], n: 8, v: 1e9, c: 8, sn: [[1, 10, 9, 1e9], [2, 10, 8, 1e9], [3, 10, 7, 1e9]] };
  const f = e => S.fusion([], {}, { ttS: { titre: "S", ...e } }, [kk])[0].k, proche = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} ${b}`);
  proche(f({ s: "envie" }).c, (9 + 8 / 2 + 7 / 4) / 1.75);     // rien vu : le début compte plus
  proche(f({ s: "fini", vu: 1 }).c, (8 + 7 / 2) / 1.5);        // saison 1 vue
  proche(f({ s: "fini", vu: 2 }).c, 7);
  proche(f({ s: "fini", vu: 3 }).c, 8);                         // tout vu : la note de la série
  proche(f({ s: "fini", vu: 2 }).ct, 8);                        // ses goûts s'apprennent sur la note de la série
});

test("séries : fin de la saison en cours", () => {
  const j = "2026-12-24", f = (fs, o = {}) => S.finSaison({ k: { fs, ...o } }, j);
  assert.match(f([4, "2027-01-22", 0, 5, 10]).txt, /Saison 4 : dernier épisode le 22 janvier · 5 épisodes sur 10/);
  assert.match(f([2, "2027-01-15", 1, 3, 8]).txt, /vers le 15 janvier \(estimation\)/);
  assert.deepEqual([f([4, "2026-12-20", 0, 8, 8]).complet, f([1, "2026-12-20", 2, 3, 3]).complet, f(null, { et: "Ended" }).complet], [true, false, true]);
  assert.match(f([4, "2026-12-20", 0, 8, 8]).txt, /Saison 4 complète depuis le 20 décembre/);
  assert.match(f([2, "2027-04-01", 3, 12, 13]).txt, /au moins jusqu'au 1er avril/);
  assert.equal(f(null), null);
});

test("série du catalogue marquée vue jusqu'à la saison 1 : à rattraper tout de suite, sans attendre le robot", () => {
  const kk = { id: "ttB", t: "Bad", g: ["Crime"], n: 7.4, v: 32937, c: 7.3, sa: 3, sn: [[1, 10, 7.5, 9000], [2, 8, 7.7, 900]], fs: [2, "2027-02-03", 0, 4, 10] };
  const x = S.fusion([], {}, { ttB: { titre: "Bad", s: "fini", vu: 1 } }, [kk])[0];
  assert.equal(x.dates, null);
  assert.ok(S.aRattraper(x));
  assert.deepEqual([S.suite(x).saison, S.suite(x).derniere], [2, 2]);   // pas la 3, seulement annoncée
  assert.ok(!S.aRattraper(S.fusion([], {}, { ttB: { titre: "Bad", s: "fini", vu: 2 } }, [kk])[0]));
});
test("un titre noté depuis la recherche, sans genres connus, reste visible dans son onglet", () => {
  const e = { tt9: { s: "fini", n: 8, titre: "Hors catalogue", fiche: { id: "tt9", t: "Hors catalogue", a: 2024, n: 8, v: 900, c: 7.2 } }, tt8: { s: "fini", titre: "Pas animée", fiche: { id: "tt8", t: "Pas animée", g: ["Drama"], n: 8, v: 900 } } };
  assert.deepEqual(S.Animes.fusion([], null, e, []).map(x => [x.titre, x.s, x.n]), [["Hors catalogue", "fini", 8]]);
  assert.deepEqual(S.fusion([], null, e, []).map(x => x.id).sort(), ["tt8", "tt9"]);
});
test("série animée notée depuis Séries : reprise dans Animés, sans écraser ce qui y est", () => {
  const etatS = { a: { s: "fini", n: 7, maj: 5 }, b: { s: "envie", maj: 5 }, c: { s: "fini", n: 9, maj: 5 }, d: { s: "fini", maj: 5 }, e: { s: null, maj: 5 }, f: { s: "fini", maj: 5 } };
  const parIdA = new Map([["a", { s: null }], ["b", { s: null }], ["c", { s: "fini" }], ["d", { s: null }], ["e", { s: null }]]);
  // a : à reprendre ; b : retirée dans Animés ; c : déjà notée ; d : visible dans Séries ; f : inconnue d'Animés
  assert.deepEqual(S.aReprendre(etatS, new Set(["d"]), { b: { s: null, maj: 9 } }, parIdA), { a: etatS.a });
});
