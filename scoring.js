// Score v3 (22/12/2026), réglé sur le test d'envie de Gaylor : 96 jeux notés à l'aveugle.
//   score = 0,25 × qualité + 0,75 × goûts
//   - qualité : rang (centile) de la note SteamDB parmi les candidats de la même tranche d'avis
//     (< 2 000, 2 000-20 000, > 20 000), plancher de 100 avis ; jeux console : rang de la note Metacritic entre eux
//   - goûts : ressemblance avec ses jeux notés ≥ 8 (tags TF-IDF pondérés par rang) + ce que ses réponses au test
//     apprennent sur les étiquettes, en centile parmi les candidats. Le voisin le plus proche compte pour 60 %, les deux
//     suivants 25 et 15 % (un genre peu exploré n'est pas pénalisé) ; un voisin noté 10 compte 1,3 fois plus qu'un 8.
//   - un jeu noté dans le test est calculé comme les autres : les réponses ne servent qu'à régler le calcul
//   - au plus 3 jeux d'un même genre dans les 20 premiers
// Utilisable dans le navigateur (window.Scoring) et dans Node (module.exports).
(function (root) {
  const TRANCHES = [2000, 20000];
  const PLANCHER_AVIS = 100, PLANCHER_ADULTES = 20;
  const NOTE_AIME = 8;
  const POIDS_VOISINS = [0.6, 0.25, 0.15], BONUS_NOTE = 0.15;
  const PART_QUALITE = 0.25, PART_ENVIES = 0.2, RIDGE = 0.7, MIN_ENVIES = 20;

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
  function profil(notes, autres = []) {   // autres : tags des candidats, pour mesurer la rareté d'une étiquette dans tout le catalogue
    const avecTags = notes.filter(p => typeof p.note === "number" && normTags(p.tags).length);
    const idf = idfOf([...avecTags.map(p => normTags(p.tags)), ...autres.map(normTags).filter(t => t.length)]);
    const all = avecTags.map(p => ({ id: p.id, title: p.title, note: p.note, v: vec(normTags(p.tags), idf) }));
    return { idf, aimes: all.filter(p => p.note >= NOTE_AIME), tous: all };
  }

  // Ressemblance d'un jeu + ses voisins pour l'explication (des deux côtés)
  function ressemblance(tags, prof, id) {   // id : le jeu lui-même, à ne pas comparer à sa propre note
    const v = vec(normTags(tags), prof.idf);
    // Cosinus avec tous les jeux notés d'un coup, par un index étiquette -> jeux (le catalogue compte des milliers de jeux)
    if (!prof.index) { prof.index = new Map(); prof.tous.forEach((p, i) => { for (const [t, x] of p.v) (prof.index.get(t) || prof.index.set(t, []).get(t)).push([i, x]); }); }
    const s = new Float64Array(prof.tous.length);
    for (const [t, x] of v) for (const [i, y] of prof.index.get(t) || []) s[i] += x * y;
    // Une seule lecture : les 3 meilleurs parmi ses jeux aimés, et les 5 plus proches tous confondus (sans trier des milliers de fois)
    const fort = i => s[i] * (1 + BONUS_NOTE * (prof.tous[i].note - NOTE_AIME)), aimes = [], proches = [];
    const garder = (l, i, val, max) => {
      if (l.length === max && val <= l[max - 1][1]) return;
      let k = l.length; while (k > 0 && l[k - 1][1] < val) k--;
      l.splice(k, 0, [i, val]); if (l.length > max) l.pop();
    };
    for (let i = 0; i < s.length; i++) {
      if (!(s[i] > 0) || (id != null && prof.tous[i].id === id)) continue;
      garder(proches, i, s[i], 5);
      if (prof.tous[i].note >= NOTE_AIME) garder(aimes, i, fort(i), POIDS_VOISINS.length);
    }
    const voisin = ([i]) => ({ i, title: prof.tous[i].title, note: prof.tous[i].note, s: s[i] });
    const top = aimes.map(voisin), valeur = aimes.reduce((t, a, k) => t + POIDS_VOISINS[k] * a[1], 0);
    const contre = proches.map(voisin).find(p => p.note <= 6 && p.s >= 0.3) || null;
    return { valeur, voisins: top, contre };
  }

  // ---------- étiquettes apprises du test d'envie ----------
  // envies : [{id, tags, note 1-10, origine}]. Régression ridge (forme duale) sur les étiquettes. L'origine (repéré dans le sheet,
  // sortie récente, ancien) est isolée : les jeux du sheet étaient déjà choisis, ce n'est pas un goût pour leurs étiquettes.
  function apprendreEnvies(envies, idf) {
    const l = envies.filter(e => normTags(e.tags).length), n = l.length;
    if (n < MIN_ENVIES) return null;
    const V = l.map(e => vec(normTags(e.tags), idf)), my = l.reduce((s, e) => s + e.note, 0) / n;
    const M = l.map((e, i) => [...l.map((f, j) => cos(V[i], V[j]) + (e.origine === f.origine ? 9 : 0) + (i === j ? RIDGE : 0)), e.note - my]);
    for (let c = 0; c < n; c++) for (let q = c + 1; q < n; q++) { const f = M[q][c] / M[c][c]; if (f) for (let j = c; j <= n; j++) M[q][j] -= f * M[c][j]; }
    const a = Array(n); for (let i = n - 1; i >= 0; i--) { let s = M[i][n]; for (let j = i + 1; j < n; j++) s -= M[i][j] * a[j]; a[i] = s / M[i][i]; }
    const w = new Map(); V.forEach((v, i) => { for (const [t, x] of v) w.set(t, (w.get(t) || 0) + a[i] * x); });
    return w;
  }
  function effetEnvies(tags, w, idf) {
    if (!w) return { effet: 0, plus: [], moins: [] };
    const e = [...vec(normTags(tags), idf)].map(([t, x]) => [t, x * (w.get(t) || 0)]).sort((a, b) => b[1] - a[1]);
    return { effet: e.reduce((s, x) => s + x[1], 0), plus: e.filter(x => x[1] >= 0.05).slice(0, 3).map(x => x[0]), moins: e.filter(x => x[1] <= -0.05).slice(-3).reverse().map(x => x[0]) };
  }

  // ---------- qualité équitable ----------
  function tranche(g) {
    // Jeux adultes peu connus : comparés entre eux, dès 20 avis (demande de Gaylor : ils passent sous les radars)
    if (g.adulte && g.steamdb != null && (g.steamdbN || 0) >= PLANCHER_ADULTES && g.steamdbN < TRANCHES[0]) return "adulte";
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
    return { petit: "Confidentiel", adulte: "Confidentiel", moyen: "Connu", gros: "Très connu", console: "Console" }[t] || "Peu d'avis";
  }

  // ---------- calcul complet ----------
  // candidats : [{id, title, tags, steamdb, steamdbN, metacritic?}] ; notes : jeux notés
  function classer(candidats, notes, envies = []) {
    const prof = profil(notes, candidats.map(g => g.tags)), w = apprendreEnvies(envies, prof.idf);
    const groupes = {};
    for (const g of candidats) {
      const t = tranche(g);
      if (t) (groupes[t] = groupes[t] || []).push(noteQualite(g));
    }
    const rangQ = Object.fromEntries(Object.entries(groupes).map(([t, v]) => [t, centiles(v)]));
    const res = candidats.map(g => {
      const r = ressemblance(g.tags, prof, g.id), t = tranche(g);
      return { g, r, envie: effetEnvies(g.tags, w, prof.idf), qualite: t ? rangQ[t](noteQualite(g)) : null };
    });
    // Sans aucun jeu aimé, les goûts ne veulent rien dire : la qualité prend leur place. Plein poids dès 3 jeux aimés
    // (à 8, les 18+ restaient triés par qualité : corrélation 0,94 avec elle pour 3 notes)
    const confiance = Math.min(1, (notes.filter(n => n.note >= NOTE_AIME).length + envies.length / 10) / 3), partGouts = (1 - PART_QUALITE) * confiance;
    const rangA = centiles(res.map(x => x.r.valeur));
    const brut = x => rangA(x.r.valeur) + PART_ENVIES * x.envie.effet, rangG = centiles(res.map(brut));
    for (const x of res) {
      x.gouts = rangG(brut(x));
      x.score = x.qualite == null ? null : (1 - partGouts) * x.qualite + partGouts * x.gouts;
      x.partGouts = partGouts;
    }
    const rangS = centiles(res.filter(x => x.score != null).map(x => x.score));
    for (const x of res) {
      x.centile = x.score == null ? null : rangS(x.score);
      x.verdict = x.centile == null ? "Sans note" : x.centile >= 0.95 ? "Pour toi" : x.centile >= 0.5 ? "À considérer" : "Probablement pas";
    }
    // Pourquoi ce score de goûts : tags en commun avec chaque jeu proche, tags qui l'en éloignent, et repères pour situer la ressemblance
    const tri = res.map(x => x.r.valeur).sort((a, b) => a - b), repere = p => tri[Math.floor(p * (tri.length - 1))] || 0;
    res.expliquer = x => {
      const v = vec(normTags(x.g.tags), prof.idf), partage = new Set();
      const voisins = x.r.voisins.map(k => {
        const b = prof.tous[k.i].v, c = [...v].filter(([t]) => b.has(t)).map(([t, y]) => [t, y * b.get(t)]).sort((m, n) => n[1] - m[1]);
        for (const [t] of c) partage.add(t);
        return { ...k, communs: c.filter(y => y[1] >= 0.005).slice(0, 5).map(y => y[0]) };
      });
      // Part de chaque tag dans l'identité du jeu : les tags rares et placés en tête pèsent le plus
      const ecarts = [...v].filter(([t, y]) => !partage.has(t) && y * y >= 0.04).sort((m, n) => n[1] - m[1]).slice(0, 4).map(([t]) => t);
      return { valeur: x.r.valeur, mediane: repere(0.5), haut: repere(0.9), voisins, ecarts, effet: x.envie.effet };
    };
    // Score qu'aurait eu un jeu déjà noté s'il ne l'était pas : sa propre note est retirée, puis il est classé parmi les suggestions.
    // Sans note publique fiable, seuls les goûts comptent (partiel).
    res.estimer = (g, note) => {
      const r = ressemblance(g.tags, prof, g.id), t = tranche(g), rq = t && rangQ[t], q = rq ? rq(noteQualite(g)) : null;
      const env = envies.some(e => e.id === g.id) ? effetEnvies(g.tags, apprendreEnvies(envies.filter(e => e.id !== g.id), prof.idf), prof.idf) : effetEnvies(g.tags, w, prof.idf);
      const gouts = rangG(brut({ r, envie: env })), aimes = notes.filter(n => n.note >= NOTE_AIME && n.id !== g.id).length;
      const pg = (1 - PART_QUALITE) * Math.min(1, (aimes + envies.length / 10) / 3);
      return { score: q == null ? gouts : (1 - pg) * q + pg * gouts, gouts, qualite: q, partiel: q == null, voisin: r.voisins[0] || null };
    };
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
        if (a.repere) f.repere = true;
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

  // Intrus du catalogue : démos, jeux pour casque VR, titres sans aucune lettre latine (presque toujours non traduits)
  function intrus(titre, tags) {
    const t = normTags(tags).indexOf("vr");
    return /\b(prologue|demo|playtest)\)?\s*$/i.test(titre) || /\bVR\b/.test(titre) || (t >= 0 && t < 3)
      || (!/\p{Script=Latin}/u.test(titre) && /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}]/u.test(titre));
  }

  // Goût pour chaque étiquette (page « Mes goûts », pour comprendre ; le score, lui, compare les jeux entiers).
  // Écart à sa moyenne, en points : jeux notés, et réponses au test à moitié poids (chacune comparée à celles de même origine).
  // Quatre jeux neutres sont ajoutés pour qu'un seul jeu ne fasse pas un goût.
  function goutsParTag(notes, envies = []) {
    const moy = l => l.reduce((t, x) => t + x.note, 0) / (l.length || 1), m = moy(notes), par = {}, out = new Map();
    for (const e of envies) (par[e.origine] = par[e.origine] || []).push(e);
    const mo = Object.fromEntries(Object.entries(par).map(([o, l]) => [o, moy(l)]));
    const voir = (x, cle, ecart, poids) => { for (const t of new Set(normTags(x.tags).slice(0, 20))) {
      const o = out.get(t) || out.set(t, { tag: t, jeux: [], envies: [], somme: 0, poids: 0 }).get(t);
      o[cle].push(x); o.somme += poids * ecart; o.poids += poids;
    } };
    for (const n of notes) voir(n, "jeux", n.note - m, 1);
    for (const e of envies) voir(e, "envies", e.note - mo[e.origine], 0.5);
    return [...out.values()].map(o => ({ tag: o.tag, jeux: o.jeux, envies: o.envies, gout: o.somme / (o.poids + 4), moyenne: o.jeux.length ? moy(o.jeux) : null }));
  }

  const api = { goutsParTag, intrus, tirerTest, apprendreEnvies, PART_QUALITE, normTags, steamdbRating, profil, sansEdition, fusionnerEditions, ressemblance, tranche, notoriete, classer, ordonner, centiles,
                TRANCHES, PLANCHER_AVIS, NOTE_AIME };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Scoring = api;
})(typeof window !== "undefined" ? window : globalThis);
