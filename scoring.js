// Score v6 (23/12/2026), principe de Gaylor : une NOTE PRÉVUE sur 10 = part × ses goûts + (1 − part) × avis du public.
//   - la part des goûts dépend de la ressemblance du jeu noté le plus proche : 20 % -> 30, 35 % -> 50, 50 % -> 63, 95 % -> 82.
//     Un jeu qui ne ressemble à rien de connu est donc jugé surtout sur les avis du public
//   - ses goûts : sa moyenne + ce que ses jeux notés apportent OU enlèvent ; un jeu très proche pèse beaucoup plus qu'un
//     jeu un peu proche (ressemblance au carré). Processus gaussien, noyau = cosinus TF-IDF des étiquettes au carré
//   - avis du public : rang de la note SteamDB (ou Metacritic) dans le catalogue, ramené à son échelle de notes (6,4 à 8)
//   - écart de qualité (v6, idée de Gaylor) : un jeu aimé tire moins vers le haut un jeu bien plus mal noté que lui (copie ratée),
//     un jeu peu aimé tire moins vers le bas un jeu bien mieux noté que lui (la crème d'un genre dont il n'a testé que le moyen)
//   - échelle resserrée de moitié (v7) : ses jeux prévus à 9,4 valaient en réalité 8,2. Même classement, erreur 1,20 -> 1,04
//   - réglé sur ses 238 notes et 95 envies, chaque jeu prévu sans sa propre note
//   - dans les 20 premiers : au plus 3 jeux d'un même genre, et 2 inspirés du même jeu noté
// Utilisable dans le navigateur (window.Scoring) et dans Node (module.exports).
(function (root) {
  const TRANCHES = [2000, 20000];
  const PLANCHER_AVIS = 100, PLANCHER_ADULTES = 20;
  const PENTE_ENVIE = 1.3;        // une envie varie plus qu'une note
  const FORCE = 2, BRUIT_NOTE = 1, BRUIT_ENVIE = 2, LIBRE = 25;   // variances ; LIBRE : niveau propre à chaque origine du test
  const AMPLEUR = 1.2, ECART_PUBLIC = 0.4;                        // étalement des goûts et des avis du public, en points
  const PENTE_PART = 1.5, MOITIE = 0.35;                          // part des goûts = 50 % quand le plus proche ressemble à 35 %
  const ECART_ADULTE = 0.2;                                       // 18+ : l'avis du public ne dit rien de ses envies (mesuré sur 118 réponses)
  const TOLERANCE = 0.5, DECLIN = 0.5;                                // écart de note publique sans effet, puis vitesse à laquelle l'influence s'efface
  const RANG_BAS = 0.02, PENTE_BAS = 0.1;                         // sous les 2 % les plus mal notés : 0,1 point par point SteamDB ou Metacritic
  const MOYENNE_DEPART = 7, INCONNU = 0.4;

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
  function idfOf(docs, min = 1) {   // min : une étiquette plus rare est ignorée
    const df = new Map();
    for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) || 0) + 1);
    const N = docs.length, idf = new Map();
    for (const [t, c] of df) idf.set(t, c < min ? 0 : Math.log((N + 1) / (c + 0.5)));
    return idf;
  }
  function vec(tags, idf, egal) {   // egal : étiquettes sans ordre d'importance (séries)
    const v = new Map();
    if (egal) { for (const t of tags) if (idf.get(t) > 0) v.set(t, idf.get(t)); }
    else tags.slice(0, 20).forEach((t, i) => { if (!v.has(t)) v.set(t, (idf.get(t) ?? 1) / Math.sqrt(1 + i)); });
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

  // Inverse d'une matrice symétrique (Gauss-Jordan) ; quelques centaines de lignes, moins de 0,1 s
  function inverser(A, n) {
    const M = Float64Array.from(A), I = new Float64Array(n * n); for (let i = 0; i < n; i++) I[i * n + i] = 1;
    for (let c = 0; c < n; c++) {
      const p = 1 / M[c * n + c];
      for (let j = 0; j < n; j++) { M[c * n + j] *= p; I[c * n + j] *= p; }
      for (let l = 0; l < n; l++) { if (l === c) continue; const f = M[l * n + c]; if (!f) continue;
        for (let j = 0; j < n; j++) { M[l * n + j] -= f * M[c * n + j]; I[l * n + j] -= f * I[c * n + j]; } }
    }
    return I;
  }

  // Ce que ses notes et ses envies apprennent. notes, envies : [{id, title, tags, note, steamdb…}] ; docs : tags du catalogue
  function apprendre(notes, envies, docs, { egal = false, min = 1, ecart = ECART_PUBLIC } = {}) {
    const ok = l => l.filter(p => typeof p.note === "number" && normTags(p.tags).length), N = ok(notes), E = ok(envies), tous = [...N, ...E], n = tous.length;
    const idf = idfOf([...N.map(p => normTags(p.tags)), ...docs.map(normTags).filter(t => t.length)], min);
    const base = (N.reduce((s, p) => s + p.note, 0) + 5 * MOYENNE_DEPART) / (N.length + 5);
    const V = tous.map(p => vec(normTags(p.tags), idf, egal)), pente = tous.map((_, i) => (i < N.length ? 1 : PENTE_ENVIE));
    const A = new Float64Array(n * n);
    for (let i = 0; i < n; i++) for (let j = i; j < n; j++) {
      const c = cos(V[i], V[j]);
      let k = FORCE * c * c * pente[i] * pente[j];
      if (i >= N.length && j >= N.length && tous[i].origine === tous[j].origine) k += LIBRE;
      if (i === j) k += i < N.length ? BRUIT_NOTE : BRUIT_ENVIE;
      A[i * n + j] = A[j * n + i] = k;
    }
    const inv = inverser(A, n), reste = tous.map((p, i) => p.note - base), alpha = new Float64Array(n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) alpha[i] += inv[i * n + j] * reste[j];
    const index = new Map(); V.forEach((v, i) => { for (const [t, x] of v) (index.get(t) || index.set(t, []).get(t)).push([i, x]); });
    const place = new Map(); tous.forEach((p, i) => { if (p.id != null) (place.get(p.id) || place.set(p.id, []).get(p.id)).push(i); });
    return { tous, nNotes: N.length, egal, ecart, idf, base, V, pente, inv, alpha, index, place };
  }

  // Apports de chaque jeu connu à la prévision d'un jeu. Sa propre note ou réponse, s'il en a une, est retirée du calcul.
  // publicG : avis du public sur g ; m.publics : avis du public sur chaque jeu connu
  function apports(g, m, publicG = null) {
    const n = m.tous.length, v = vec(normTags(g.tags), m.idf, m.egal), s = new Float64Array(n), soi = g.id == null ? [] : m.place.get(g.id) || [];
    for (const [t, x] of v) for (const [i, y] of m.index.get(t) || []) s[i] += x * y;
    let al = m.alpha;
    if (soi.length) { al = Float64Array.from(al); const k = soi[0], f = al[k] / m.inv[k * n + k]; for (let i = 0; i < n; i++) al[i] -= m.inv[i * n + k] * f; for (const i of soi) al[i] = 0; }
    const garde = new Float64Array(n).fill(1); let jeux = 0, test = 0, connu = 0, proche = null; const plus = [], moins = [];
    const garder = (l, i, a, max) => { const val = Math.abs(a); if (l.length === max && val <= Math.abs(l[max - 1][1])) return; let k = l.length; while (k && Math.abs(l[k - 1][1]) < val) k--; l.splice(k, 0, [i, a]); if (l.length > max) l.pop(); };
    for (let i = 0; i < n; i++) {
      if (!(s[i] > 0) || soi.includes(i)) continue;
      let a = AMPLEUR * FORCE * s[i] * s[i] * m.pente[i] * al[i];
      const pi = m.publics ? m.publics[i] : null;
      if (publicG != null && pi != null) a *= garde[i] = Math.exp(-Math.max(0, (a > 0 ? pi - publicG : publicG - pi) - TOLERANCE) / DECLIN);
      if (i >= m.nNotes) { test += a; continue; }
      jeux += a; if (s[i] > connu) { connu = s[i]; proche = [i, a]; }
      garder(a > 0 ? plus : moins, i, a, 3);
    }
    const voisin = ([i, a]) => ({ i, title: m.tous[i].title, note: m.tous[i].note, s: s[i], apport: a, garde: garde[i] });
    return { jeux, test, connu, proche: proche && voisin(proche), plus: plus.map(voisin), moins: moins.map(voisin) };
  }

  // Règle de Gaylor : plus le plus proche ressemble, plus ses goûts comptent ; le public (null = inconnu) fait le reste
  function melanger(m, a, public_) {
    const c = Math.pow(a.connu, PENTE_PART), part = c / (c + Math.pow(MOITIE, PENTE_PART));
    const malus = public_ == null ? 0 : Math.min(0, public_ - plancher(m));   // nettement mauvais pour le public : ses goûts partent de plus bas
    const gouts = Math.max(1, Math.min(10, m.base + malus + a.jeux + a.test));
    return { a, part, gouts, malus, public: public_, prevu: part * gouts + (1 - part) * (public_ ?? m.base) };
  }
  // Le jeu noté qui fait à lui seul plus de 70 % du bonus, ou null : la prévision repose sur lui
  function pilier(a) {
    const bonus = a.jeux + a.test, p = a.plus[0];
    return p && bonus >= 0.3 && p.apport > 0.7 * bonus ? p : null;
  }
  const plancher = m => m.base + m.ecart * quantileNormal(RANG_BAS);
  // Étiquettes partagées avec un élément noté, de la plus importante à la moins importante
  function communs(g, i, m) { const v = vec(normTags(g.tags), m.idf, m.egal), b = m.V[i]; return [...v].filter(([t]) => b.has(t)).map(([t, y]) => [t, y * b.get(t)]).sort((x, y) => y[1] - x[1]).filter(x => x[1] >= 0.01).map(x => x[0]); }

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

  // Écart (en écarts-types) d'un rang entre 0 et 1, approximation d'Acklam simplifiée
  function quantileNormal(p) {
    if (p > 0.5) return -quantileNormal(1 - p);
    const t = Math.sqrt(-2 * Math.log(p));
    return -(t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t * t * t));
  }

  function notoriete(g) {
    const t = tranche(g);
    return { petit: "Confidentiel", adulte: "Confidentiel", moyen: "Connu", gros: "Très connu", console: "Console" }[t] || "Peu d'avis";
  }

  // ---------- calcul complet ----------
  // candidats : [{id, title, tags, steamdb, steamdbN, metacritic?}] ; notes : jeux notés
  function classer(candidats, notes, envies = [], { ecart = ECART_PUBLIC } = {}) {
    const groupes = {};
    for (const g of candidats) { const t = tranche(g); if (t) (groupes[t] = groupes[t] || []).push(noteQualite(g)); }
    const rangQ = Object.fromEntries(Object.entries(groupes).map(([t, v]) => [t, centiles(v)]));
    const m = apprendre(notes, envies, candidats.map(g => g.tags), { ecart });
    // Avis du public sur son échelle : un jeu au milieu du catalogue vaut sa moyenne
    const valeurs = { steam: Object.entries(groupes).flatMap(([t, v]) => (t === "console" ? [] : v)), console: groupes.console || [] };
    const rangP = { steam: centiles(valeurs.steam), console: centiles(valeurs.console) };
    const bas = Object.fromEntries(Object.entries(valeurs).map(([k, v]) => [k, [...v].sort((a, b) => a - b)[Math.floor(RANG_BAS * v.length)]]));
    const avis = g => {
      const t = tranche(g); if (!t) return null;
      const k = t === "console" ? t : "steam", v = noteQualite(g), c = valeurs[k].length ? rangP[k](v) : 0.5;
      return Math.max(1, m.base + m.ecart * quantileNormal(Math.max(RANG_BAS, Math.min(1 - RANG_BAS, c))) - PENTE_BAS * Math.max(0, bas[k] - v || 0));
    };
    m.publics = m.tous.map(x => avis(x) ?? m.base);   // Minecraft, League of Legends… sans note : supposés moyens, sinon leurs copies ratées resteraient en haut
    const prevoir = g => { const p = avis(g); return melanger(m, apports(g, m, p), p); };
    const res = candidats.map(g => {
      const p = prevoir(g), t = tranche(g);
      return { g, ...p, base: m.base, inconnu: p.a.connu < INCONNU, qualite: t ? rangQ[t](noteQualite(g)) : null, score: t ? p.prevu / 10 : null };
    });
    const rangS = centiles(res.filter(x => x.score != null).map(x => x.score));
    for (const x of res) {
      x.centile = x.score == null ? null : rangS(x.score);
      x.verdict = x.centile == null ? "Sans note" : x.centile >= 0.95 ? "Pour toi" : x.centile < 0.4 ? "Probablement pas" : x.inconnu ? "À découvrir" : "À considérer";
    }
    // Tags partagés avec un jeu noté, du plus important au moins important
    res.communs = (g, i) => communs(g, i, m).slice(0, 4);
    // Note qu'il aurait prévue pour un jeu déjà noté, sans connaître cette note
    res.estimer = g => { const p = prevoir(g); return { prevu: p.prevu, score: p.prevu / 10, partiel: !tranche(g), a: p.a, malus: p.malus, gouts: p.gouts, public: p.public, part: p.part }; };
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
      // Au plus `max` par genre, et 2 venant du même jeu noté (sinon un seul 10 remplit le haut de la liste)
      const gnr = genreDe(x), src = x.a && x.a.proche && x.a.proche.s >= INCONNU ? "jeu:" + x.a.proche.i : null;
      if (out.length < tete && ((gnr && (compte[gnr] || 0) >= max) || (src && (compte[src] || 0) >= 2))) { reportes.push(x); continue; }
      if (gnr) compte[gnr] = (compte[gnr] || 0) + 1;
      if (src) compte[src] = (compte[src] || 0) + 1;
      out.push(x);
      if (out.length === tete) { out.push(...reportes); reportes.length = 0; }
    }
    const variee = Math.min(tete, out.length), res = out.concat(reportes);
    return Object.defineProperty(res, "variee", { value: variee });   // nombre de places de la sélection variée ; la suite est par note
  }

  // Tirage du test d'envie : un tiers de « Pour toi », un tiers de terrain inconnu (là où une réponse apprend le plus),
  // un tiers au hasard dans le reste. Alternés, pour qu'un test arrêté en route reste équilibré.
  // Suite du test : 4 questions sur 5 sur les jeux placés le plus haut (là où une erreur gêne le plus), 3 au plus par jeu noté
  // ressemblant ; le reste au hasard, pour ne pas tourner en rond. Mélangés : on ne sait pas lesquels sont en tête.
  function tirerHaut(res, n, hasard = Math.random) {
    const nb = new Map(), haut = [];
    for (const x of res.filter(x => x.score != null).sort((a, b) => b.score - a.score)) {
      if (haut.length >= Math.round(n * 0.8)) break;
      const c = x.a && x.a.proche ? x.a.proche.i : -1; if ((nb.get(c) || 0) >= 3) continue;
      nb.set(c, (nb.get(c) || 0) + 1); haut.push(x.g.id);
    }
    const out = [...haut, ...tirerTest(res.filter(x => !haut.includes(x.g.id)), n - haut.length, hasard)];
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(hasard() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  }
  function tirerTest(res, n, hasard = Math.random) {
    const paquets = [[], [], []];
    for (const x of res) if (x.score != null) paquets[x.verdict === "Pour toi" ? 0 : x.inconnu ? 1 : 2].push(x.g.id);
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

  const api = { apprendre, apports, melanger, pilier, communs, ECART_PUBLIC, ECART_ADULTE, goutsParTag, intrus, tirerTest, tirerHaut, normTags, steamdbRating, sansEdition, fusionnerEditions, tranche, notoriete, classer, ordonner, centiles,
                TRANCHES, PLANCHER_AVIS, INCONNU };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Scoring = api;
})(typeof window !== "undefined" ? window : globalThis);
