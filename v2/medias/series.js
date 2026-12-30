/* Séries et animés : port sans interface de `creerSeries` (series.js v1). Une seule fabrique, deux réglages.
   x = { id, titre, k fiche courte (champs décrits en tête de series.js v1), s statut, n note, vu dernière saison vue, vm dernière étape vue (animés), dates, doute } */
import { net, jourUTC, pour, partie, nonVides, plat } from "../noyau/outils.js";
export const INDE = ["Hindi", "Tamil", "Telugu", "Malayalam", "Bengali", "Kannada", "Marathi", "Punjabi", "Panjabi", "Gujarati", "Urdu"];
/** Langues masquées : communes aux séries, animés et films */
export const masquee = (k, C) => { const l = C.reg.langues || ["inde"]; return l.includes("inde") && (k.p === "IN" || INDE.includes(k.l)) || l.includes(k.l); };
export const passeDocs = (k, choix) => { const d = (k.g || []).includes("Documentary"); return choix === "tous" || (choix === "seuls" ? d : !d); };

export function creerSeries(M) {
  const score = (n, v) => (v * n + M.poids * 7) / (v + M.poids);
  const court = s => s && (s.t ? s : { id: s.id, t: s.titre, a: s.annee, g: s.genres, n: s.note, v: s.votes, c: score(s.note, s.votes), m: s.mini });
  // ---------- étapes (animés, d'après MyAnimeList) ----------
  const sortie = (e, j) => !!e[5] && e[5] <= j && (e[6] != null || e[5].length === 10);
  function rangVu(x, j) {
    const se = (x.k || {}).se || [], v = se.findIndex(e => e[0] === x.vm);
    if (x.vm === 0) return -1;
    if (v >= 0) return v;
    if (x.s !== "fini" && x.s !== "encours") return -1;
    const tv = se.map((e, i) => [e, i]).filter(([e]) => !e[10] && sortie(e, j) && (e[2] === "s" || x.k.fi)), tout = x.s === "fini" && (x.vu == null || x.k.fi || !(x.attendue && x.vu === x.attendue - 1) && x.vu >= ((x.dates || {}).saisons || Infinity));
    const l = tv.filter(([e]) => tout || (e[3] || 1) <= (x.vu || 0));
    return l.length ? l[l.length - 1][1] : -1;
  }
  const restantes = (x, j) => { const n = rangVu(x, j); return ((x.k || {}).se || []).filter((e, i) => i > n && !e[10]); };
  const moyenneEtapes = l => { const n = l.filter(e => e[6]); return n.length ? { mn: n.reduce((s, e, i) => s + e[6] / 2 ** i, 0) / n.reduce((s, e, i) => s + 1 / 2 ** i, 0), mv: n[0][7] } : null; };
  const scoreMal = m => (m.mv * m.mn + 20000 * 7) / (m.mv + 20000);
  // ---------- saisons (séries, animation occidentale) ----------
  function saisonsNotees(k) {
    const l = k.sn || [], ne = l.reduce((t, s) => t + s[1], 0), moy = l.reduce((t, s) => t + s[1] * s[2], 0) / ne;
    return k.se || l.length < 2 || !k.n ? [] : l.map(([s, e, m, v]) => ({ s, e, v, n: Math.min(10, k.n + (m - moy) * v / (v + 500)) }));
  }
  function noterSaisons(x) {
    const l = saisonsNotees(x.k), vues = x.s === "fini" || x.s === "encours" ? x.vu ?? (x.s === "fini" ? Infinity : 0) : 0, r = l.filter(o => o.s > vues);
    if (!r.length) return x;
    const nr = r.reduce((t, o, i) => t + o.n / 2 ** i, 0) / r.reduce((t, o, i) => t + 1 / 2 ** i, 0);
    return { ...x, k: { ...x.k, nr, c: score(nr, x.k.v), ct: x.k.c } };
  }
  function noterEtapes(x, j) {
    if (!x.k || !x.k.se) return x.k && x.k.sn ? noterSaisons(x) : x;
    const t = moyenneEtapes(x.k.se.filter(e => !e[10])), a = moyenneEtapes(restantes(x, j)) || t;
    return t ? { ...x, k: { ...x.k, mn: a.mn, mv: a.mv, c: scoreMal(a), ct: scoreMal(t) } } : x;
  }
  function assembler(liste, robot, etat, cat, j) {
    const parCle = new Map(((robot || {}).fiches || []).map(f => [f.cle, f])), fiches = new Map((cat || []).map(k => [k.id, k])), out = new Map();
    for (const t of liste) {
      const f = parCle.get(t.cle) || {}, lie = f.serie && f.confiance !== "doute", id = lie ? f.serie.id : "c:" + t.cle, e = etat[id] || {};
      const saisons = (f.dates || {}).saisons || 0, st = t.s === "envie" || t.s === "repere" ? null : t.s;   // le sheet ne met rien « à voir »
      if (!lie && !st && !e.s) continue;
      const vu = t.sa ? t.sa - 1 : /1st season/i.test(t.o || "") ? 1 : t.s === "fini" ? saisons || null : null, k = lie ? fiches.get(id) || court(f.serie) : null;
      out.set(id, { id, cle: t.cle, titre: k ? k.t : t.t, k, dates: f.dates || null, s: st, n: t.n2 != null ? t.n2 : t.n, vu, attendue: t.sa, dateTexte: t.d, doute: lie ? null : f.serie ? [f.serie, ...(f.autres || [])].map(court) : [], ...net(e) });
    }
    const dates = (robot || {}).dates || {};
    for (const k of fiches.values()) if (!out.has(k.id)) out.set(k.id, { id: k.id, titre: k.t, k, dates: dates[k.id] || null, s: null, ...net(etat[k.id]) });
    for (const [id, e] of Object.entries(etat)) if (!out.has(id) && e.titre && e.s) out.set(id, { id, k: court(e.fiche) || null, dates: dates[id] || null, ...e });
    return [...out.values()].filter(x => !x.k || !x.k.g || M.garde(x.k)).map(x => noterEtapes(x, j))   // sans genres connus : ajouté depuis la recherche, déjà dans le bon onglet
     ;
  }
  /** Première rencontre d'une série vue : ses saisons déjà sorties sont retenues, pour repérer les suivantes. La v1 l'enregistre ; ici en mémoire seulement (lecture seule). */
  function retenues(D, j) {
    const lot = {};
    for (const x of assembler(D.liste, D.robot, D.etat, [], j)) if (x.s === "fini" && x.k && x.vu && (D.etat[x.id] || {}).vu == null) lot[x.id] = { ...(D.etat[x.id] || {}), titre: x.titre, vu: x.vu };
    return lot;
  }
  const fusion = (D, C) => assembler(D.liste, D.robot, { ...D.etat, ...retenues(D, C.jour) }, D.cat, C.jour);

  const saisonsSorties = x => { const k = x.k || {}, l = k.sn || []; return Math.max((x.dates || {}).saisons || 0, (k.fs || [0])[0], l.length ? l[l.length - 1][0] : 0) || k.sa || 0; };
  function suite(x, C) {
    if (x.s !== "fini" && x.s !== "encours") return null;
    if (x.k && x.k.se) {
      const l = restantes(x, C.jour), e = l[0]; if (!e) return null;
      if (sortie(e, C.jour)) return { type: "sortie", etape: e, reste: l.filter(o => sortie(o, C.jour)).length };
      return e[5] && e[5].length === 10 ? { type: "datee", etape: e, date: e[5] } : { type: "annoncee", etape: e, texte: e[5] || "" };
    }
    const d = x.dates || {}, vu = x.vu || 0, ep = d.episode;
    if ((vu || x.s === "encours") && saisonsSorties(x) > vu) return { type: "sortie", saison: vu + 1, derniere: saisonsSorties(x), diffusion: ep && ep.saison === vu + 1 && ep.numero > 1 ? ep.date : null };
    if (d.suite && d.suite.saison > vu) return { type: d.suite.date ? "datee" : "annoncee", saison: d.suite.saison, date: d.suite.date };
    if (x.attendue && x.attendue > vu) return { type: "annoncee", saison: x.attendue, texte: x.dateTexte };
    return null;
  }
  const aRattraper = (x, C) => x.s === "fini" && (suite(x, C) || {}).type === "sortie";
  // Il attend que tous les épisodes soient sortis. etat : complet | encours | incertain | inconnu ; null = rien à dire
  function finSaison(x, C) {
    const k = x.k || {}, f = (x.dates || {}).fs || k.fs, finie = k.et === "Ended";
    if (k.fi) return null;
    if (!f) return finie ? { complet: true, etat: "terminee" } : null;
    const o = { saison: k.se ? null : f[0], fin: f[1], estimee: f[2] === 1, sortis: f[3], prevus: f[4], terminee: finie };
    if (f[2] === 2) return { ...o, complet: false, etat: "inconnue" };
    if (f[1] > C.jour) return { ...o, complet: false, etat: f[2] === 3 ? "aumoins" : "encours" };
    return { ...o, complet: true, etat: "complete" };
  }
  // Dessins animés pour enfants : masqués par défaut, sans perdre ceux qu'un large public adulte note très bien
  function pourEnfants(ks) {
    const out = new Set(), garde = new Set(), debut = k => plat(k.t.split(":")[0]);
    for (const k of ks) {
      const t = (k.th || []).join("|"), fam = (k.g || []).includes("Family"), petits = /preschool/.test(t);
      if (k.l === "Japanese" || k.se || /adult|mature/.test(t) || (k.g || []).includes("Documentary") || !(fam || /child|kids|preschool/.test(t))) { if (/adult|mature/.test(t)) garde.add(debut(k)); continue; }
      const v = k.v || 0, n = k.n || 0;
      if (!petits && !fam && (n >= 8 && v >= 20000 || n >= 8.5 && v >= 10000 || /teen/.test(t) && n >= 8 && v >= 5000)) garde.add(debut(k)); else out.add(k);
    }
    const ids = new Set();
    for (const k of out) if (!(k.t.includes(":") && garde.has(debut(k)) && !/preschool/.test((k.th || []).join("|")))) ids.add(k.id);
    return ids;
  }
  const estEnfant = (k, D, C) => { const c = (C.reg.enfantsMain || {})[k.id]; return c != null ? !!c : (D.enfants || (D.enfants = pourEnfants(D.xs.filter(x => x.k).map(x => x.k)))).has(k.id); };
  const passeEnfants = (k, D, C) => { const c = C.reg.enfants || "masquer"; return !M.origine || c === "tous" || (c === "seuls") === estEnfant(k, D, C); };
  const origineDe = k => k.l === "Japanese" || k.p === "JP" ? "jp" : ["Chinese", "Korean"].includes(k.l) || ["CN", "KR", "TW"].includes(k.p) ? "as" : "occ";
  const visible = (x, D, C) => !masquee(x.k, C) && passeDocs(x.k, C.reg["docs" + M.r] || "tous") && passeEnfants(x.k, D, C);
  function passe(k, f, C) {
    if (f.genres && f.genres.length && !f.genres.some(g => (k.g || []).includes(g))) return false;
    if (f.sortie && !(f.sortie === "an" ? (k.d || "") >= jourUTC(C.t, 365) && k.d <= C.jour : f.sortie === "2020" ? k.a >= 2020 : f.sortie === "2010" ? k.a >= 2010 && k.a < 2020 : k.a < 2010)) return false;
    return !f.longueur || (f.longueur === "film" ? !!k.fi : f.longueur === "serie" ? !k.fi : f.longueur === "mini" ? !!k.m : f.longueur === "1" ? !k.m && (k.sa || 1) <= 3 : (k.sa || 1) >= 4);
  }
  const TRI = { populaires: x => x.k.w || 0, meilleurs: pour, nouvelles: pour };
  function selection(xs, vue, C, jours = 0) {
    const min = jours && xs.some(x => x.k && x.k.de) ? jourUTC(Date.parse(C.jour), jours) : "", an = jourUTC(Date.parse(C.jour), 365);
    const ok = { populaires: k => k.w > 0 && (k.de || "") >= min, meilleurs: k => k.c >= 7.5, nouvelles: k => (k.d || "") >= an && k.d <= C.jour && (k.n >= 7 && k.v >= 500 || k.mn >= 7 && k.mv >= 3000) }[vue];
    return xs.filter(x => x.k && ok(x.k)).sort((a, b) => TRI[vue](b) - TRI[vue](a));
  }
  const periode = C => C.reg["periode" + M.r] ?? 31, triPop = C => C.reg["triPop" + M.r] || "vues";

  function explorer(D, C, { vue = "populaires", filtres: f = {}, vus = false }) {
    const strict = vue === "populaires", choisies = selection(D.xs, vue === "meilleurs" && f.sortie === "an" ? "nouvelles" : vue, C, periode(C)), dedans = new Set(choisies), siennes = new Set(D.xs.filter(x => x.k && (x.s === "envie" || aRattraper(x, C)))), ori = (M.origine && C.reg.origineA) || "";
    const tout = [...choisies, ...(strict ? [] : [...siennes].filter(x => !dedans.has(x)))].filter(x => (!strict && siennes.has(x) || visible(x, D, C)) && x.s !== "non" && passe(x.k, f, C) && (!f.complet || (f.complet === "oui") === (finSaison(x, C) || { complet: true }).complet) && (!ori || origineDe(x.k) === ori))
      .sort((a, b) => TRI[vue](b) - TRI[vue](a) || pour(b) - pour(a));
    if (strict && triPop(C) === "score") tout.sort((a, b) => pour(b) - pour(a));
    const deja = new Set(tout.filter(x => (x.s === "fini" || x.s === "encours") && !siennes.has(x)));
    return { parties: [partie("tout", "", vus ? tout : tout.filter(x => !deja.has(x)))], deja: deja.size };
  }
  const suites = (D, C) => D.xs.filter(x => x.s === "fini").map(x => ({ x, q: suite(x, C) })).filter(o => o.q);
  function suivi(D, C) {
    const t = suites(D, C), de = ty => t.filter(o => o.q.type === ty), l = o => o.map(z => z.x);
    return nonVides([partie("cours", "En cours", D.xs.filter(x => x.s === "encours")), partie("rattraper", "À rattraper", l(de("sortie"))),
      partie("bientot", "Bientôt", l(de("datee").sort((a, b) => a.q.date.localeCompare(b.q.date)))), partie("annonces", M.e ? "Annoncées" : "Annoncés", l(de("annoncee")))]);
  }
  function mes(D, C) {
    const envie = x => x.s === "envie" || aRattraper(x, C);
    return { avoir: D.xs.filter(envie).sort((a, b) => envie(b) - envie(a) || pour(b) - pour(a)), finis: D.xs.filter(x => x.s === "fini").sort((a, b) => (b.n ?? -1) - (a.n ?? -1) || pour(b) - pour(a)),
      ecartes: D.xs.filter(x => x.s === "non"), averifier: D.xs.filter(x => x.doute && x.s !== "non") };
  }
  const rail = (D, C, vue, n = 14) => selection(D.xs, vue, C, periode(C)).filter(x => !x.s && visible(x, D, C)).slice(0, n);
  function chercher(D, C, q, index) {
    const m = plat(q).split(" ").filter(Boolean); if (!m.join("").length) return { miens: [], autres: [] };
    const ok = t => { const p = " " + plat(t); return m.every(w => p.includes(" " + w)); }, lien = q.match(/tt\d{6,}/), miens = D.xs.filter(x => x.s && x.s !== "non" && ok(x.titre)).slice(0, 8), pris = new Set(miens.map(x => x.id));
    const autres = (index || []).filter(i => !pris.has(i[0]) && (lien ? i[0] === lien[0] : ok(i[1]))).slice(0, 20)
      .map(i => D.par.get(i[0]) || { id: i[0], titre: i[1], k: { id: i[0], t: i[1], a: i[2], n: i[3], v: i[4], c: i[4] >= 100 ? score(i[3], i[4]) : null }, dates: null, s: null });
    return { miens, autres };
  }
  return { ...M, fusion, retenues, suite, aRattraper, finSaison, saisonsNotees, saisonsSorties, rangVu, restantes, pourEnfants, selection, explorer, suivi, mes, rail, chercher, visible,
    aFaire: (D, C) => suites(D, C).filter(o => o.q.type === "sortie").length };
}
export const Series = creerSeries({ cle: "serie", r: "", e: "e", poids: 5000, garde: k => !(k.g || []).includes("Animation") });
export const Animes = creerSeries({ cle: "anime", r: "A", e: "", poids: 2000, garde: k => (k.g || []).includes("Animation"), origine: true });
/** Séries animées notées autrefois depuis Séries : montrées dans Animés si rien n'y a été dit d'elles (v1 du 28/12/2026). Ici en mémoire seulement. */
export const aReprendre = (etatS, visiblesS, etatA, parA) => Object.fromEntries(Object.entries(etatS).filter(([id, e]) => e && e.s && !visiblesS.has(id) && parA.has(id) && !parA.get(id).s && !(etatA[id] || {}).maj));
