const test = require("node:test"), assert = require("node:assert");
const G = require("../../gouts.js");
const k = (...th) => ({ th, g: [] });

test("thèmes : étiquettes brutes regroupées, le bruit disparaît", () => {
  assert.deepEqual(G.themes(k("american 4dx", "hbo", "crunchyroll anime")), []);
  assert.deepEqual(G.themes(k("american science fiction action", "television shows set in new york city", "@Ana Li")), ["Action", "Science-fiction", "Grande ville", "@Ana Li"]);
  assert.deepEqual(G.themes(k("american with live action and animation", "star wars skywalker saga", "television shows adapted into video games")), ["Suite ou saga"]);
  assert.deepEqual(G.themes({ th: [], g: ["Sci-Fi", "Comedy"] }), ["Comédie", "Science-fiction"]);
});
test("goûts : écart à la moyenne du média, 3 titres au moins", () => {
  const x = (n, ...t) => ({ s: "fini", n, titre: "T" + n, k: k(...t) });
  const r = G.calculer([{ media: "film", xs: [x(9, "heist"), x(9, "heist"), x(9, "heist"), x(5, "horror"), x(5, "horror"), { ...x(1, "heist"), s: "envie" }] }, { media: "serie", xs: [x(4, "western"), x(4, "western"), x(4, "western")] }]);
  assert.equal(r.nb, 8); assert.deepEqual(r.l.map(o => o.tag), ["Braquage", "Western"]);
  assert.ok(r.l[0].gout > 0.5 && Math.abs(r.l[1].gout) < 1e-9);   // il note toutes ses séries 4 : le western n'y est ni aimé ni évité
});
test("toutes les étiquettes : poids, divulgâchage, mineurs écartés du contenu sexuel", () => {
  const t = { noms: ["Magic", "Cats", "Twist", "Child X", "Nudity"], familles: ["World Building", "Sexual Content"], f: [0, 0, 0, 1, 1], t: {} }, xs = [];
  for (let i = 0; i < 6; i++) { xs.push({ id: "m:" + i, titre: "T" + i, s: i ? "fini" : "encours", lu: true, n: i < 3 ? 9 : 5, k: {} }); t.t["m:" + i] = i < 3 ? [0, 8 + 4, 16 + 1, 24, 32] : [32]; }
  const { nb, l } = G.calculerTags(xs, t), g = n => l.find(o => o.tag === n);
  assert.equal(nb, 6); assert.ok(g("Magic").gout > g("Cats").gout && g("Cats").gout > 0);   // un détail compte moins
  assert.ok(!g("Twist") && !g("Child X") && g("Nudity").f === "Sexual Content");   // Twist : caché pour le titre en cours, il n'en reste que 2
  assert.equal(G.calculerTags(xs, t, 1).l.find(o => o.tag === "Twist").jeux.length, 2);
});
