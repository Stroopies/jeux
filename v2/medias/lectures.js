/* Mangas (normal et 18+), livres et BD : ports sans interface de mangas.js et livres.js v1. Même famille, deux descriptions.
   Suivi par chapitre ou tome lu (`ch`). Statuts : envie, encours, pause, arret, fini, non ; une note compte dès que la lecture a commencé (`lu`). */
import { net, jourUTC, pour, partie, nonVides, plat } from "../noyau/outils.js";
const LUS = ["encours", "pause", "arret", "fini"], RETARD = 20;
const masque = (k, l) => (k.g || []).some(g => l.includes(g));
const NETS = new Map(), propre = t => { let v = NETS.get(t); if (v == null) NETS.set(t, v = " " + t.split("|").map(plat).join("| ")); return v; };
/** r : 3 titre exact, 2 début, 1 tous les mots, 0 rien ; t2 : le titre alternatif qui répond */
export function trouver(q, titres, alt) {
  const p = plat(q), m = p.split(" ").filter(Boolean), colle = p.replace(/ /g, ""); let best = 0, t2 = "";
  if (!m.length) return { r: 0, t2 };
  const note = t => { const y = t ? propre(t) : " ", x = y.slice(1); return !x ? 0 : x === p || (colle.length > 3 && x.replace(/ /g, "") === colle) ? 3 : x.startsWith(p) ? 2 : m.every(w => y.includes(" " + w)) ? 1 : 0; };
  for (const t of titres) best = Math.max(best, note(t));
  const A = best < 3 && alt ? propre(alt) : ""; if (A && (m.every(w => A.includes(" " + w)) || (colle.length > 3 && A.replace(/ /g, "").includes(colle)))) for (const t of alt.split("|")) { const n = note(t); if (n > best) { best = n; t2 = t; } }
  return { r: best, t2 };
}
const rangs = l => l.map((o, i) => ({ ...o, i })).sort((a, b) => b.r - a.r || a.i - b.i);
const parNote = (a, b) => (b.n ?? -1) - (a.n ?? -1) || pour(b) - pour(a);
const dansPeriode = (jours, C) => (jours ? jourUTC(C.t, jours) : "");

/** Écrans communs. O = { selection, aRattraper, passe, type, periode, triPop, masques } ; tous reçoivent C */
function ecrans(O) {
  const cachee = (x, vue, C) => masque(x.k, O.masques(C)) && (vue === "populaires" || !(x.s === "envie" || O.aRattraper(x)));
  return {
    explorer(D, C, { vue = "populaires", filtres: f = {}, vus = false }) {
      const ty = O.type(C), tout = O.selection(D.xs, vue, C, f.sortie === "an", O.periode(C)).filter(x => !cachee(x, vue, C) && O.passe(x.k, f, C) && (!ty || x.k.ty === ty));
      if (vue === "populaires" && O.triPop(C) === "score") tout.sort((a, b) => pour(b) - pour(a));
      const l = tout.filter(x => !(x.lu && !O.aRattraper(x))); return { parties: [partie("tout", "", vus ? tout : l)], deja: tout.length - l.length };
    },
    mes: D => ({ avoir: D.xs.filter(x => x.s === "envie" || O.aRattraper(x)).sort((a, b) => pour(b) - pour(a)), cours: D.xs.filter(x => x.s === "encours" || x.s === "pause").sort(parNote), finis: D.xs.filter(x => x.s === "fini").sort(parNote),
      ecartes: D.xs.filter(x => x.s === "non" || x.s === "arret"), averifier: D.xs.filter(x => x.doute && x.s !== "non") }),
    rail(D, C, _, n = 14) { const ty = O.type(C); return O.selection(D.xs, "populaires", C, false, O.periode(C)).filter(x => !x.s && !masque(x.k, O.masques(C)) && (!ty || x.k.ty === ty)).slice(0, n); },
    visible: (x, D, C) => !masque(x.k, O.masques(C)),
    aFaire: D => D.xs.filter(O.aRattraper).length,
  };
}
const genresOk = (k, f) => !(f.genres && f.genres.length) || f.genres.some(g => (k.g || []).includes(g));

// ---------- mangas ----------
const scoreM = (n, v) => (v * n + 35000) / (v + 5000);
export const estManga18 = x => !!(x.x || (x.k || {}).x);
export function fusionMangas(D) {
  const ids = new Set(D.cat.map(k => k.id)), cat = [...D.cat, ...Object.values(D.directs || {}).filter(k => !ids.has(k.id) && D.etat[k.id])];
  const parCle = new Map(((D.robot || {}).fiches || []).map(f => [f.cle, f])), fiches = new Map(cat.map(k => [k.id, k])), out = new Map(), etat = D.etat;
  for (const t of D.liste) {
    const f = parCle.get(t.cle) || {}, lie = f.id && f.confiance !== "doute" && fiches.has(f.id), id = lie ? f.id : "c:" + t.cle, k = lie ? fiches.get(id) : null;
    if (out.has(id) || f.confiance === "exclu") continue;
    out.set(id, { id, cle: t.cle, titre: k ? k.t : t.t, k, s: t.s, n: t.n, ch: t.ch, x: t.x, hl: t.hl, doute: lie ? null : [f.id, ...(f.autres || [])].map(i => fiches.get(i)).filter(Boolean), ...net(etat[id]) });
  }
  for (const k of fiches.values()) if (!out.has(k.id)) out.set(k.id, { id: k.id, titre: k.t, k, s: null, ...net(etat[k.id]) });
  for (const [id, e] of Object.entries(etat)) if (!out.has(id) && e.titre && e.s) out.set(id, { id, k: e.fiche || null, ...e });
  return [...out.values()].map(x => ({ ...x, lu: LUS.includes(x.s) }));
}
const brut = x => Math.max((x.k || {}).dc || 0, (x.k || {}).ch || 0), decale = x => !!brut(x) && x.ch != null && brut(x) + (x.dec || 0) < x.ch;
const dernierM = x => (brut(x) && !decale(x) ? brut(x) + (x.dec || 0) : 0), retardM = x => (x.ch == null || !dernierM(x) ? 0 : Math.max(0, dernierM(x) - x.ch));
const rattraperM = x => x.s === "encours" && retardM(x) > 0 && (retardM(x) >= RETARD || (x.k || {}).et === "fini");
function selectionM(xs, vue, C, recents, jours = 0) {
  const min = jours && xs.some(x => x.k && x.k.de) ? dansPeriode(jours, C) : "";
  const ok = vue === "populaires" ? x => x.k.w > 0 && (x.k.de || "") >= min : x => (recents ? x.k.n >= 7 && (x.k.x || x.k.v >= 150) : x.k.x ? x.k.c >= 7.2 : x.k.c >= 7.5 && !x.k.src) || x.s === "envie" || rattraperM(x);
  return xs.filter(x => x.k && x.s !== "non" && ok(x)).sort(vue === "populaires" ? (a, b) => b.k.w - a.k.w : (a, b) => pour(b) - pour(a));
}
function passeM(k, f, C) {
  if (!genresOk(k, f) || f.etat && (f.etat === "fini") !== (k.et === "fini")) return false;
  return !f.sortie || (f.sortie === "an" ? (k.d || "") >= jourUTC(C.t, 365) && k.d <= C.jour : f.sortie === "2020" ? k.a >= 2020 : f.sortie === "2010" ? k.a >= 2010 && k.a < 2020 : k.a < 2010);
}
/** « 8, 11+ » -> [{ n: 8, p: false }, { n: 11, p: true }] : chapitres préférés, écrits comme dans son sheet */
export const lireFav = t => { const m = new Map(); for (const [, n, p] of String(t || "").matchAll(/(\d+(?:\.\d+)?)\s*(\+?)/g)) m.set(+n, !!p); return [...m].sort((a, b) => a[0] - b[0]).map(([n, p]) => ({ n, p })); };
const creerMangas = x18 => ({
  cle: x18 ? "manga18" : "manga", monde: x18 ? "18" : "normal", retard: retardM, dernier: dernierM, aRattraper: rattraperM, selection: selectionM,
  ...ecrans({ selection: selectionM, aRattraper: rattraperM, passe: passeM, type: C => C.reg.typeM || "", periode: C => C.reg.periodeM ?? 31, triPop: C => C.reg.triPopM || "vues", masques: C => C.reg["genresMasquesM" + (x18 ? "18" : "")] || ["Boys Love"] }),
  suivi(D) {
    const cours = D.xs.filter(x => x.s === "encours").sort((a, b) => retardM(b) - retardM(a) || (b.n || 0) - (a.n || 0));
    return nonVides([partie("rattraper", "À rattraper", cours.filter(rattraperM).sort((a, b) => (b.n || 0) - (a.n || 0) || retardM(b) - retardM(a))), partie("cours", "En cours", cours.filter(x => !rattraperM(x))), partie("pause", "En pause", D.xs.filter(x => x.s === "pause"))]);
  },
  // Chapitres préférés : 18+ seulement, dans la v1 comme ici
  favoris(D) { const lus = D.xs.filter(x => x.lu).sort((a, b) => (b.n ?? -1) - (a.n ?? -1) || a.titre.localeCompare(b.titre, "fr")), oui = lus.filter(x => (x.rl && x.s === "fini") || lireFav(x.hl).length); return nonVides([partie("favoris", "", oui), partie("sans", "Sans chapitre marqué", lus.filter(x => !oui.includes(x)))]); },
  chercher(D, C, q, index, noms = {}) {
    if (!plat(q)) return { miens: [], autres: [] };
    const n = (q.match(/myanimelist\.net\/manga\/(\d+)/) || [])[1], lien = n && "m:" + n;
    const miens = rangs(D.xs.filter(x => x.s && x.s !== "non").map(x => ({ x, ...(lien ? { r: x.id === lien ? 3 : 0, t2: "" } : trouver(q, [x.titre, x.k && x.k.to], noms[x.id])) })).filter(o => o.r)).slice(0, 8), pris = new Set(miens.map(o => o.x.id));
    const autres = rangs((index || []).filter(i => !pris.has(i[0])).map(i => ({ i0: i, ...(lien ? { r: i[0] === lien ? 3 : 0, t2: "" } : trouver(q, [i[1], i[5]], noms[i[0]])) })).filter(o => o.r)).slice(0, 20)
      .map(({ i0: i, t2 }) => ({ t2, x: D.par.get(i[0]) || { id: i[0], titre: i[1], s: null, k: { id: i[0], t: i[1], to: i[5], a: i[2], n: i[3], v: i[4], ty: i[6], ...(x18 ? { x: 1 } : {}), ...(i[7] ? { src: "b", c: i[3] } : { c: scoreM(i[3], i[4]) }) } } }));
    return { miens: miens.map(o => o.x), autres: autres.map(o => o.x), par: new Map([...miens, ...autres].filter(o => o.t2).map(o => [o.x.id, o.t2])) };
  },
});
export const Mangas = creerMangas(false), Mangas18 = creerMangas(true);

// ---------- livres et BD ----------
export const estBD = x => !!(x.x || (x.k || {}).x);
export function fusionLivres(D, C) {
  const ids = new Set(D.cat.map(k => k.id)), cat = [...D.cat, ...Object.values(D.directs || {}).filter(k => !ids.has(k.id) && D.etat[k.id])], alias = (D.robot || {}).alias || {}, out = new Map(), par = new Map();
  for (const [id, e] of Object.entries(D.etat)) { const i = alias[id] || id; if (!par.has(i) || (par.get(i).maj || 0) < (e.maj || 0)) par.set(i, e); }
  for (const k of cat) if (!out.has(k.id)) out.set(k.id, { id: k.id, titre: k.t, s: null, ...net(par.get(k.id)), k });
  for (const [id, e] of par) if (!out.has(id) && e.titre && e.s) out.set(id, { id, k: e.fiche || null, ...e });
  return [...out.values()].map(x => suivante({ ...x, titre: (x.k && x.k.t) || x.titre, lu: LUS.includes(x.s) }, C.jour));
}
function suivante(x, j) {   // série commencée : le score porte sur les tomes sortis qu'il n'a pas lus
  const k = x.k; if (!k || !x.ch || !k.tm || !k.c) return x;
  const r = k.tm.filter(t => t[0] > x.ch && t[4] && (!t[2] || t[2] <= j)); if (!r.length) return x;
  const p = r.reduce((s, t, i) => s + 0.5 ** i, 0), n = r.reduce((s, t, i) => s + t[3] * 0.5 ** i, 0) / p, v = r[0][4], P = k.x ? 30 : 150;
  return { ...x, k: { ...k, nr: n, c: (v * n + P * 7.6) / (v + P), ct: k.c } };
}
const dernierL = x => (x.k || {}).dc || 0, retardL = x => (x.ch == null || !dernierL(x) ? 0 : Math.max(0, dernierL(x) - x.ch)), rattraperL = x => x.s === "encours" && x.ch > 0 && retardL(x) > 0;
function selectionL(xs, vue, C, _, jours = 0) {
  const min = dansPeriode(jours, C), ok = vue === "populaires" ? x => x.k.w > 0 && (x.k.de || !(x.k.d > C.jour)) && (!min || (x.k.de || "") >= min) : x => x.k.b || x.s === "envie" || rattraperL(x);
  return xs.filter(x => x.k && x.s !== "non" && ok(x)).sort(vue === "populaires" ? (a, b) => b.k.w - a.k.w : (a, b) => pour(b) - pour(a));
}
function passeL(k, f, C) {
  if (!genresOk(k, f) || f.etat && f.etat !== (!k.dc ? "seul" : k.et === "fini" ? "fini" : "cours")) return false;
  return !f.sortie || (f.sortie === "an" ? (k.d || "") >= jourUTC(C.t, 365) && k.d <= C.jour : f.sortie === "2010" ? k.a >= 2010 : f.sortie === "1980" ? k.a >= 1980 && k.a < 2010 : k.a < 1980);
}
export const venir = (k, C) => (k.av && k.av[2] > C.jour ? { tome: k.av[0], date: k.av[2] } : k.d > C.jour ? { tome: null, date: k.d } : null);
const creerLivres = bd => { const r = bd ? "B" : "L"; return {
  cle: bd ? "bd" : "livre", retard: retardL, dernier: dernierL, aRattraper: rattraperL, selection: selectionL,
  ...ecrans({ selection: selectionL, aRattraper: rattraperL, passe: passeL, type: C => C.reg["type" + r] || "", periode: C => C.reg["periode" + r] ?? 365, triPop: C => C.reg["triPop" + r] || "vues", masques: C => C.reg["genresMasques" + r] || [] }),
  suivi(D, C) {
    const cours = D.xs.filter(x => x.s === "encours").sort((a, b) => (b.n || 0) - (a.n || 0) || (b.maj || 0) - (a.maj || 0)), quand = x => (x.k.av ? x.k.av[2] : x.k.d);
    const av = D.xs.filter(x => (x.lu && x.s !== "arret" || x.s === "envie") && venir(x.k || {}, C)).sort((a, b) => quand(a).localeCompare(quand(b)));
    return nonVides([partie("rattraper", "Suite à lire", cours.filter(rattraperL)), partie("cours", "En cours", cours.filter(x => !rattraperL(x))), partie("bientot", "Bientôt", av.filter(x => x.s !== "encours")), partie("pause", "En pause", D.xs.filter(x => x.s === "pause"))]);
  },
  chercher(D, C, q, index, noms = {}) {
    if (!plat(q)) return { miens: [], autres: [] };
    const miens = rangs(D.xs.filter(x => x.s && x.s !== "non").map(x => ({ x, ...trouver(q, [x.titre, x.k && x.k.to], noms[x.id]) })).filter(o => o.r)).slice(0, 8), pris = new Set(miens.map(o => o.x.id));
    const autres = rangs((index || []).filter(([id]) => !pris.has(id)).map(([id, i]) => ({ id, i0: i, ...trouver(q, [i[0], i[4]], noms[id]) })).filter(o => o.r)).slice(0, 20)
      .map(({ id, i0: i, t2 }) => ({ t2, x: D.par.get(id) || { id, titre: i[0], s: null, k: { id, t: i[0], a: i[1], n: i[2], v: i[3], to: i[4], ty: i[5], c: i[2] ? (i[3] * i[2] + (bd ? 228 : 1140)) / (i[3] + (bd ? 30 : 150)) : null, leger: 1, ...(bd ? { x: 1 } : {}) } } }));
    return { miens: miens.map(o => o.x), autres: autres.map(o => o.x), par: new Map([...miens, ...autres].filter(o => o.t2).map(o => [o.x.id, o.t2])) };
  },
}; };
export const Livres = creerLivres(false), BD = creerLivres(true);
