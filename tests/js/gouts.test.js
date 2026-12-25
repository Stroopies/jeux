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
