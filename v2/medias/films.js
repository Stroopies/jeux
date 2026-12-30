/* Films : port sans interface de films.js v1. Fiche courte k décrite en tête de ce fichier v1. */
import { net, jourUTC, pour, partie, nonVides, plat } from "../noyau/outils.js";
import { masquee, passeDocs } from "./series.js";
const score = (n, v) => (v * n + 175000) / (v + 25000);
const court = s => s && (s.t ? s : { id: s.id, t: s.titre, a: s.annee, g: s.genres, n: s.note, v: s.votes, c: s.note ? score(s.note, s.votes) : null });
function fusion(D) {
  const parCle = new Map(((D.robot || {}).fiches || []).map(f => [f.cle, f])), fiches = new Map((D.cat || []).map(k => [k.id, k])), out = new Map(), etat = D.etat;
  for (const t of D.liste) {
    const f = parCle.get(t.cle) || {}, lie = f.serie && f.confiance !== "doute", id = lie ? f.serie.id : "c:" + t.cle, k = lie ? fiches.get(id) || court(f.serie) : null, st = t.s === "envie" || t.s === "repere" ? null : t.s;
    if (!lie && !st && !(etat[id] || {}).s) continue;
    out.set(id, { id, cle: t.cle, titre: k ? k.t : t.t, k, s: st, n: t.n, doute: lie ? null : f.serie ? [f.serie, ...(f.autres || [])].map(court) : [], ...net(etat[id]) });
  }
  for (const k of fiches.values()) if (!out.has(k.id)) out.set(k.id, { id: k.id, titre: k.t, k, s: null, ...net(etat[k.id]) });
  for (const [id, e] of Object.entries(etat)) if (!out.has(id) && e.titre && e.s) out.set(id, { id, k: court(e.fiche) || null, ...e });
  return [...out.values()];
}
const sorti = (k, j) => (k.d ? k.d <= j : !!k.n);
function suites(xs) {
  const par = new Map(xs.map(x => [x.id, x])), out = new Map();
  for (const y of xs) { const x = y.s === "fini" && y.k && y.k.su && par.get(y.k.su); if (x && x.k && x.s !== "fini" && x.s !== "non") out.set(x.id, { x, de: y }); }
  return [...out.values()];
}
function passe(k, f, C) {
  if (f.genres && f.genres.length && !f.genres.some(g => (k.g || []).includes(g))) return false;
  if (f.sortie && !(f.sortie === "an" ? (k.d || "") >= jourUTC(C.t, 365) : f.sortie === "2020" ? k.a >= 2020 : f.sortie === "2000" ? k.a >= 2000 && k.a < 2020 : k.a < 2000)) return false;
  return !f.duree || (!!k.du && (f.duree === "100" ? k.du <= 100 : f.duree === "140" ? k.du > 100 && k.du <= 140 : k.du > 140));
}
function selection(xs, vue, C, jours = 0) {
  const j = C.jour, avant = n => jourUTC(Date.parse(j), n), min = jours ? avant(jours) : "", an = avant(365), date = k => k.d || (k.a ? k.a + "-01-01" : "");
  const ok = { populaires: k => k.w > 0 && sorti(k, j) && date(k) >= min, meilleurs: k => k.c >= 7.5, nouveaux: k => k.d && k.d >= an && k.d <= j && k.n >= 6.5 && k.v >= 1000, avenir: k => k.d > j }[vue];
  return xs.filter(x => x.k && ok(x.k)).sort(vue === "populaires" || vue === "avenir" ? (a, b) => (b.k.w || 0) - (a.k.w || 0) : (a, b) => pour(b) - pour(a));
}
const visible = (x, C) => !masquee(x.k, C) && passeDocs(x.k, C.reg.docsF || "tous") && x.s !== "non";
export const Films = {
  cle: "film", visible: (x, D, C) => visible(x, C), fusion, selection, suites, sorti,
  explorer(D, C, { vue = "populaires", filtres: f = {}, vus = false }) {
    const tout = selection(D.xs, vue === "meilleurs" && f.sortie === "an" ? "nouveaux" : vue, C, C.reg.periodeF ?? 365).filter(x => visible(x, C) && passe(x.k, f, C));
    if (vue === "populaires" && (C.reg.triPopF || "vues") === "score") tout.sort((a, b) => pour(b) - pour(a));
    const l = tout.filter(x => x.s !== "fini"); return { parties: [partie("tout", "", vus ? tout : l)], deja: tout.length - l.length };
  },
  suivi(D, C) {
    const j = C.jour, q = suites(D.xs), attendus = [...new Set([...q.map(o => o.x), ...D.xs.filter(x => x.s === "envie" && x.k)])].filter(x => !sorti(x.k, j));
    return nonVides([partie("rattraper", "Suites à voir", q.filter(o => sorti(o.x.k, j)).map(o => o.x)), partie("bientot", "Bientôt", attendus.filter(x => x.k.d).sort((a, b) => a.k.d.localeCompare(b.k.d))), partie("annonces", "Annoncés", attendus.filter(x => !x.k.d))]);
  },
  mes: D => ({ avoir: D.xs.filter(x => x.s === "envie").sort((a, b) => pour(b) - pour(a)), finis: D.xs.filter(x => x.s === "fini").sort((a, b) => (b.n ?? -1) - (a.n ?? -1) || pour(b) - pour(a)), ecartes: D.xs.filter(x => x.s === "non"), averifier: D.xs.filter(x => x.doute && x.s !== "non") }),
  rail: (D, C, _, n = 14) => selection(D.xs, "populaires", C, 365).filter(x => !x.s && visible(x, C)).slice(0, n),
  aFaire: (D, C) => suites(D.xs).filter(o => sorti(o.x.k, C.jour)).length,
  chercher(D, C, q, index) {
    const m = plat(q).split(" ").filter(Boolean); if (!m.join("").length) return { miens: [], autres: [] };
    const ok = (...l) => l.some(t => { const p = " " + plat(t || ""); return m.every(w => p.includes(" " + w)); }), lien = (q.match(/tt\d{6,}/) || [])[0];
    const miens = D.xs.filter(x => x.s && x.s !== "non" && ok(x.titre, x.k && x.k.tf)).slice(0, 8), pris = new Set(miens.map(x => x.id));
    const autres = D.xs.filter(x => x.k && !pris.has(x.id) && (lien ? x.id === lien : ok(x.titre, x.k.tf))).sort((a, b) => (b.k.v || 0) - (a.k.v || 0)); autres.forEach(x => pris.add(x.id));
    for (const i of index || []) if (autres.length < 60 && !pris.has(i[0]) && (lien ? i[0] === lien : ok(i[1], i[5]))) autres.push({ id: i[0], titre: i[1], s: null, k: { id: i[0], t: i[1], tf: i[5], a: i[2], n: i[3], v: i[4], c: score(i[3], i[4]) } });
    return { miens, autres: autres.slice(0, 20) };
  },
};
