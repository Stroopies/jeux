/* Copie exacte de dev.js (v1), découpée par tests/copier_v1.py. Ne pas retoucher ici. */
  const GENRES = { "Visual Novel": "Visual novel", "Role Playing": "Jeu de rôle", Adventure: "Aventure", Simulation: "Simulation", Action: "Action", "Interactive Fiction": "Fiction interactive", Platformer: "Plateforme", Puzzle: "Réflexion", Strategy: "Stratégie", "Card Game": "Cartes", Fighting: "Combat", Shooter: "Tir", Survival: "Survie" };
  const plat = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const cleItch = l => { const m = /^https?:\/\/([\w-]+)\.itch\.io\/([\w-]+)/i.exec(l || ""); return m ? `${m[1]}/${m[2]}`.toLowerCase() : null; };
  const lienSur = l => (/^https:\/\/[^\s"'<>]+$/i.test(l || "") ? l : null);

  // « 0.10 » > « 0.9 », « 38.2 » > « 30b ». null : pas comparables (« S3 » et « 0.4 »)
  const FINI = /^(fini|termin|final|complete)/i;   // « Finished » du sheet : au-dessus de tout numéro
  function comparer(a, b) {
    if (a && b && FINI.test(a) !== FINI.test(b)) return FINI.test(a) ? 1 : -1;
    const lire = v => { const m = /^(\D*)(.*)$/.exec(String(v || "").trim().toLowerCase().replace(/^v(?=\d)/, "")); return m[2] ? [m[1].trim(), m[2].match(/\d+|[a-z]+/g) || []] : null; };
    const x = lire(a), y = lire(b); if (!x || !y || x[0] !== y[0]) return null;
    for (let i = 0; i < Math.max(x[1].length, y[1].length); i++) {
      const p = x[1][i], q = y[1][i]; if (p === q) continue;
      const np = p === undefined ? 0 : /\d/.test(p) ? +p : null, nq = q === undefined ? 0 : /\d/.test(q) ? +q : null;
      if (np != null && nq != null) { if (np !== nq) return np - nq; continue; }
      if (p === undefined) return -1; if (q === undefined) return 1;
      return np != null ? 1 : nq != null ? -1 : p < q ? -1 : 1;
    }
    return 0;
  }
  // « 11 juillet 2024 » tapé comme version : c'est une date
  const MOIS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
  function enDate(v) { const m = /^(\d{1,2})\s+(\S+)\s+(\d{4})$/.exec(String(v || "").trim()), i = m ? MOIS.indexOf(plat(m[2])) : -1; return i < 0 ? null : `${m[3]}-${String(i + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`; }
  // Version actuelle : la plus haute connue (VNDB, journal itch.io, annonces Steam, saisie à la main) ; sinon la plus récente
  function actuelle(k, r, e) {
    const l = [[k.ver, k.vd], [r.ver, r.vd], [r.ver2, r.vd2], [e.vm, e.vmd]].filter(c => c[0]);
    return l.reduce((m, c) => { if (!m) return c; const d = comparer(c[0], m[0]); return (d == null ? (c[1] || "") > (m[1] || "") : d > 0 || d === 0 && (c[1] || "") > (m[1] || "")) ? c : m; }, null);
  }
  // "version" : une version plus récente que la sienne ; "maj" : pas de numéro, mais mis à jour depuis qu'il y a joué
  function nouveau(x) {
    if (x.e.s !== "suivi" || !x.e.vj && !x.e.vjd) return "";
    const d = x.v && x.e.vj ? comparer(x.v[0], x.e.vj) : null;
    if (d != null) return d > 0 ? "version" : "";
    if (x.v && x.e.vj && x.v[0].toLowerCase() === x.e.vj.toLowerCase()) return "";
    if (x.v && x.v[1] && x.e.vjd) return x.v[1] > x.e.vjd ? "version" : "";
    return x.maj && x.e.vjd && x.maj > x.e.vjd ? "maj" : "";
  }
  function fusion(cat, etat, robot) {
    const par = new Map(), titres = new Map(), vus = new Map(), exclus = new Set((robot || {}).exclus || []), versions = (robot || {}).versions || {};
    for (const k of cat) { for (const i of [k.id, ...(k.al || [])]) if (!par.has(i)) par.set(i, k); if (!titres.has(plat(k.t))) titres.set(plat(k.t), k); }
    const xs = cat.map(k => ({ id: k.id, cle: k.id, k, e: {} })), parK = new Map(xs.map(x => [x.k, x]));
    for (const [i, e] of Object.entries(etat)) {
      if (!e || i.startsWith("c:") || exclus.has(i)) continue;
      const k = par.get(i) || (e.url && par.get("i:" + cleItch(e.url))) || (i.startsWith("x:") && titres.get(plat(e.t)));
      const x = k ? parK.get(k) : { id: i, k: {}, e: {} };
      if (!k) xs.push(x);
      if (!vus.has(x) || (e.maj || 0) > (x.e.maj || 0)) { x.e = e; x.cle = i; vus.set(x, 1); }   // retrouvé dans le catalogue depuis : même jeu
    }
    for (const x of xs) {
      const r = versions[x.cle] || {}, dj = enDate(x.e.vj), dm = enDate(x.e.vm);
      if (dj || dm) x.e = { ...x.e, ...(dj ? { vj: null, vjd: dj } : {}), ...(dm ? { vm: null } : {}) };
      x.n = x.e.n ?? null; x.sur = !!r.st;
      if (r.st) { x.k = { ...x.k, st: x.k.st || r.st, img: x.k.img || r.img }; x.bientotSteam = !!r.sa; }
      x.titre = x.k.t || x.e.t; x.cr = x.k.cr || x.e.cr || ""; x.v = actuelle(x.k, r, x.e);
      x.maj = [x.k.maj, r.maj, x.v && x.v[1]].filter(Boolean).sort().pop() || null; x.neuf = nouveau(x);
    }
    return xs;
  }
  const clesCr = x => [x.cr, x.k.pa, x.k.i && x.k.i.split("/")[0], ...(x.k.al || []).map(a => a.slice(2).split("/")[0])].filter(Boolean).map(plat);
  const suivisCr = etat => new Map(Object.entries(etat).filter(([i, e]) => i.startsWith("c:") && e && e.s === "suivi").map(([i, e]) => [i.slice(2), e]));
  // Créateurs ayant un Patreon, du plus suivi au moins suivi : somme des votes de leurs jeux sur VNDB
  function createurs(xs) {
    const m = new Map();
    for (const x of xs) { if (!x.k.pa) continue; const c = m.get(x.k.pa) || m.set(x.k.pa, { pa: x.k.pa, nom: x.cr || x.k.pa, votes: 0, jeux: [], cles: new Set() }).get(x.k.pa); c.votes += x.k.v || 0; c.jeux.push(x); clesCr(x).forEach(k => c.cles.add(k)); }
    for (const c of m.values()) { c.jeux.sort((a, b) => (b.k.v || 0) - (a.k.v || 0)); c.nom = c.jeux[0].cr || c.pa; c.maj = c.jeux.map(x => x.maj).filter(Boolean).sort().pop() || ""; }
    return [...m.values()].sort((a, b) => b.votes - a.votes);
  }
  const TRIS = {
    itch: { p: ["Populaires", x => x.k.p ? -x.k.p : null], pn: ["Nouveaux et populaires", x => x.k.pn ? -x.k.pn : null], maj: ["Mis à jour", x => x.k.p && x.maj] },
    patreon: { p: ["Populaires", x => x.k.pa ? x.k.v || 0 : null], note: ["Mieux notés", x => x.k.pa && x.k.v >= 20 ? x.k.n : null], maj: ["Mis à jour", x => x.k.pa && x.maj] },
  };
  // Un jeu noté quitte itch.io et Patreon (demande de Gaylor, 26/12/2026) : il reste dans Suivis, dans la page de son créateur et dans la recherche
  function selection(xs, vue, tri, { genre = "", sansSteam = false, q = "" } = {}) {
    const f = (TRIS[vue][tri] || TRIS[vue].p)[1], nq = plat(q);
    return xs.map(x => [f(x), x]).filter(([v, x]) => v != null && v !== false && v !== "" && x.e.s !== "non" && (x.n == null || nq) && (!genre || (x.k.gi || x.k.g || []).includes(genre)) && !(sansSteam && x.k.st) && (!nq || [x.titre, x.autre, x.cr].some(t => plat(t).includes(nq))))
      .sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0)).map(l => l[1]);
  }
  const vTxt = v => (/^\d\S*$/.test(v) ? "v" + v : v);
  const jeuxDe = (xs, cles) => xs.filter(x => clesCr(x).some(c => cles.has(c))).sort((a, b) => (b.k.v || 0) - (a.k.v || 0) || (a.k.p || 1e9) - (b.k.p || 1e9) || (b.maj || "").localeCompare(a.maj || ""));
  const aJouer = xs => xs.filter(x => x.e.aj && x.e.s !== "non").sort((a, b) => !!b.neuf - !!a.neuf || (b.maj || "").localeCompare(a.maj || ""));
export { GENRES, plat, cleItch, lienSur, comparer, actuelle, nouveau, fusion, clesCr, suivisCr, createurs, TRIS, selection, vTxt, jeuxDe, aJouer };
