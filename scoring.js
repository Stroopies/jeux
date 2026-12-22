// Score v2 de Pioche (décidé le 21/12/2026 après l'étude d'équipe et le test à l'aveugle de Gaylor).
//   score = 0,5 × qualité équitable + 0,5 × ressemblance avec ses jeux aimés
//   - qualité équitable : rang (centile) de la note SteamDB parmi les candidats de la même tranche d'avis
//     (< 2 000, 2 000-20 000, > 20 000), plancher de 100 avis ; jeux console : rang de la note Metacritic entre eux
//   - ressemblance : moyenne des 3 meilleures similarités (tags TF-IDF pondérés par rang) avec ses jeux notés ≥ 8,
//     convertie en centile parmi les candidats
//   - au plus 3 jeux d'un même genre dans les 20 premiers
// Utilisable dans le navigateur (window.Scoring) et dans Node (module.exports).
(function (root) {
  const TRANCHES = [2000, 20000];
  const PLANCHER_AVIS = 100;
  const NOTE_AIME = 8;
  const K = 3;

  const normTags = tags => (typeof tags === "string" ? tags.split(",") : tags || [])
    .map(t => String(t).trim().toLowerCase()).filter(Boolean);

  // Note SteamDB à partir des avis Steam (formule publique de SteamDB)
  function steamdbRating(pos, neg) {
    const total = pos + neg;
    if (!total) return null;
    const avg = pos / total;
    return 100 * (avg - (avg - 0.5) * Math.pow(2, -Math.log10(total + 1)));
  }

  // ---------- ressemblance ----------
  function idfOf(docs) {
    const df = new Map();
    for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) || 0) + 1);
    const N = docs.length, idf = new Map();
    for (const [t, c] of df) idf.set(t, Math.log((N + 1) / (c + 0.5)));
    return idf;
  }
  function vec(tags, idf) {
    const v = new Map();
    tags.slice(0, 20).forEach((t, i) => { if (!v.has(t)) v.set(t, (idf.get(t) ?? 1) / Math.sqrt(1 + i)); });
    let n = 0; for (const x of v.values()) n += x * x;
    n = Math.sqrt(n) || 1;
    for (const [t, x] of v) v.set(t, x / n);
    return v;
  }
  function cos(a, b) {
    if (a.size > b.size) [a, b] = [b, a];
    let s = 0; for (const [t, x] of a) s += x * (b.get(t) || 0);
    return s;
  }

  // Prépare le profil de goûts à partir des jeux notés : [{title, tags, note}]
  function profil(notes) {
    const avecTags = notes.filter(p => typeof p.note === "number" && normTags(p.tags).length);
    const idf = idfOf(avecTags.map(p => normTags(p.tags)));
    const all = avecTags.map(p => ({ id: p.id, title: p.title, note: p.note, v: vec(normTags(p.tags), idf) }));
    return { idf, aimes: all.filter(p => p.note >= NOTE_AIME), tous: all };
  }

  // Ressemblance d'un jeu + ses voisins pour l'explication (des deux côtés)
  function ressemblance(tags, prof, id) {   // id : le jeu lui-même, à ne pas comparer à sa propre note
    const v = vec(normTags(tags), prof.idf);
    const sims = prof.tous.filter(p => id == null || p.id !== id).map(p => ({ title: p.title, note: p.note, s: cos(v, p.v) })).sort((a, b) => b.s - a.s);
    const aimes = sims.filter(p => p.note >= NOTE_AIME);
    const top = aimes.slice(0, K);
    const valeur = top.length ? top.reduce((s, p) => s + p.s, 0) / K : 0;
    const contre = sims.slice(0, 5).find(p => p.note <= 6 && p.s >= 0.3) || null;
    return { valeur, voisins: top, contre };
  }

  // ---------- qualité équitable ----------
  function tranche(g) {
    if (g.steamdb != null && (g.steamdbN || 0) >= PLANCHER_AVIS)
      return g.steamdbN < TRANCHES[0] ? "petit" : g.steamdbN < TRANCHES[1] ? "moyen" : "gros";
    if (!g.steamdb && g.metacritic && g.metacritic.critic) return "console";
    return null;
  }
  const noteQualite = g => (tranche(g) === "console" ? g.metacritic.critic : g.steamdb);

  // Centile « moyen » (comme scipy.stats.percentileofscore), entre 0 et 1
  function centiles(valeurs) {
    const tri = [...valeurs].sort((a, b) => a - b), n = tri.length;
    const bas = x => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; tri[m] < x ? lo = m + 1 : hi = m; } return lo; };
    const haut = x => { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; tri[m] <= x ? lo = m + 1 : hi = m; } return lo; };
    return x => (bas(x) + haut(x)) / 2 / n;
  }

  function notoriete(g) {
    const t = tranche(g);
    return { petit: "Confidentiel", moyen: "Connu", gros: "Très connu", console: "Console" }[t] || "Peu d'avis";
  }

  // ---------- calcul complet ----------
  // candidats : [{id, title, tags, steamdb, steamdbN, metacritic?}] ; notes : jeux notés
  function classer(candidats, notes) {
    const prof = profil(notes);
    const groupes = {};
    for (const g of candidats) {
      const t = tranche(g);
      if (t) (groupes[t] = groupes[t] || []).push(noteQualite(g));
    }
    const rangQ = Object.fromEntries(Object.entries(groupes).map(([t, v]) => [t, centiles(v)]));
    const res = candidats.map(g => {
      const r = ressemblance(g.tags, prof, g.id), t = tranche(g);
      return { g, r, qualite: t ? rangQ[t](noteQualite(g)) : null };
    });
    const rangA = centiles(res.map(x => x.r.valeur));
    for (const x of res) {
      x.gouts = rangA(x.r.valeur);
      x.score = x.qualite == null ? null : 0.5 * x.qualite + 0.5 * x.gouts;
    }
    const rangS = centiles(res.filter(x => x.score != null).map(x => x.score));
    for (const x of res) {
      x.centile = x.score == null ? null : rangS(x.score);
      x.verdict = x.centile == null ? "Sans note" : x.centile >= 0.9 ? "Pour toi" : x.centile >= 0.4 ? "À considérer" : "Probablement pas";
    }
    return res;
  }

  // ---------- éditions d'un même jeu (Remastered, Definitive Edition…) ----------
  const normTitre = t => String(t || "").replace(/[™®©]/g, "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const EDITION = /[\s:,(\-–—]*\b(spacer['’]?s choice edition|game of the year(\s+edition)?|goty(\s+edition)?|[\w'’]+\s+edition|remaster(ed)?|redux|hd|director['’]?s cut|the final cut|the pristine cut)\)?\s*$/i;
  function sansEdition(titre) {
    let t = String(titre || "").replace(/[™®©]|\(steam\)/gi, "").trim();
    for (let k = 0; k < 3; k++) { const u = t.replace(EDITION, "").trim(); if (!u || u === t) break; t = u; }
    return normTitre(t);
  }
  // Une seule fiche par jeu : celle de l'édition la mieux notée (SteamDB, avec assez d'avis), les autres dans `editions`.
  // Deux jeux au titre strictement identique (original et remake) ne sont pas fusionnés. alias : id absorbé -> id gardé.
  function fusionnerEditions(jeux) {
    const groupes = new Map(), alias = new Map(), par = new Map();
    for (const g of jeux) { const c = sansEdition(g.title); (groupes.get(c) || groupes.set(c, []).get(c)).push(g); }
    for (const [c, l] of groupes) {
      if (l.length < 2 || !l.some(g => normTitre(g.title) !== c)) continue;
      const rang = g => (g.steamdb == null ? -1 : g.steamdb) - ((g.steamdbN || 0) >= PLANCHER_AVIS ? 0 : 1000);
      const [m, ...autres] = [...l].sort((a, b) => rang(b) - rang(a));
      const f = { ...m, editions: autres.map(({ id, title, year, appid, steamdb, recent }) => ({ id, title, year, appid, steamdb, recent })) };
      for (const a of autres) {
        alias.set(a.id, m.id);
        for (const k of ["hltb", "dureeMed", "coop", "metacritic", "image"]) if (f[k] == null && a[k] != null) f[k] = a[k];
        if (!(f.tags || []).length) f.tags = a.tags;
        if (a.recent) f.recent = true;
      }
      par.set(m.id, f);
    }
    return { jeux: jeux.filter(g => !alias.has(g.id)).map(g => par.get(g.id) || g), alias };
  }

  // Ordre d'affichage : score décroissant, au plus 3 jeux d'un même genre dans les 20 premiers
  function ordonner(liste, genreDe, max = 3, tete = 20) {
    const tri = [...liste].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    const out = [], reportes = [], compte = {};
    for (const x of tri) {
      const gnr = genreDe(x);
      if (out.length < tete && gnr && (compte[gnr] || 0) >= max) { reportes.push(x); continue; }
      if (gnr) compte[gnr] = (compte[gnr] || 0) + 1;
      out.push(x);
      if (out.length === tete) { out.push(...reportes); reportes.length = 0; }
    }
    return out.concat(reportes).filter((x, i, a) => a.indexOf(x) === i);
  }

  // Tirage du test d'envie : un tiers de « Pour toi », un tiers de bons jeux que les goûts font descendre (genres peu
  // explorés), un tiers au hasard dans le reste. Alternés, pour qu'un test arrêté en route reste équilibré.
  function tirerTest(res, n, hasard = Math.random) {
    const paquets = [[], [], []];
    for (const x of res) if (x.score != null) paquets[x.verdict === "Pour toi" ? 0 : x.qualite >= 0.7 && x.gouts < 0.6 ? 1 : 2].push(x.g.id);
    for (const p of paquets) for (let i = p.length - 1; i > 0; i--) { const j = Math.floor(hasard() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
    const out = [];
    while (out.length < n && paquets.some(p => p.length)) for (const p of paquets) if (p.length && out.length < n) out.push(p.pop());
    return out;
  }

  const api = { tirerTest, normTags, steamdbRating, profil, sansEdition, fusionnerEditions, ressemblance, tranche, notoriete, classer, ordonner, centiles,
                TRANCHES, PLANCHER_AVIS, NOTE_AIME };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Scoring = api;
})(typeof window !== "undefined" ? window : globalThis);
