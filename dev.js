// Jeux 18+ en développement (itch.io, Patreon) : versions jouées et actuelles, notes, découverte. Onglet visible seulement côté 18+.
// Données : dig/dev_catalogue et dig/dev (robot fetch_dev.py), dig/dev_etat (ses suivis). Ses notes d'ici n'entrent pas dans le score des jeux Steam.
const Dev = (() => {
  const { Coffre } = typeof Series !== "undefined" ? Series.outils : require("./series.js").outils;
  const CACHE = "pioche.dev", PAS = 48;
  const VIDE = () => ({ robot: null, etat: {}, cat: [], catMaj: 0, pret: false });
  const D = { ...VIDE(), m: null, suivi: null, vue: "suivis", tri: "p", genre: "", sansSteam: false, q: "", limite: PAS, demande: null, createur: null };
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
  // Même jeu sur Steam (demande de Gaylor, 26/12/2026 : Orc Massage en double) : une seule note, celle du jeu Steam, et une seule carte dans « À jouer ».
  // Lien sûr seulement : trouvé par le robot, ou même titre (« FreshWomen » n'est pas « FreshWomen - Season 3 »)
  function jumeler(xs) {
    for (const x of xs) {
      const j = x.k.st ? "s" + x.k.st : null; x.j = null; if (!j || !S.pret) continue;
      const i = infoDe(j); if (!i && !S.parId.has(j) || !x.sur && plat(titreDe(j)) !== plat(x.titre) || mondeId(j) !== "adultes") continue;
      x.j = j; if (i && typeof i.note === "number") x.n = i.note;
      const t = titreDe(j); if (t !== j && plat(t) !== plat(x.titre)) { x.autre = x.titre; x.titre = t; }   // « FallenDoll » : montré sous son titre Steam, les deux noms se cherchent
    }
    return xs;
  }
  const tous = () => jumeler(fusion(D.cat, D.etat, D.robot)), voulu = x => !!x.e.aj || !!x.j && estAJouer(x.j);
  // Pour Mes jeux : les choisis sans carte Steam, et les jeux Steam reliés à un suivi
  function pourPile() { const xs = tous().filter(x => x.e.s !== "non" && (x.e.aj || x.e.s === "suivi")), lies = new Map(xs.filter(x => x.j).map(x => [x.j, x])); return { aj: aJouer(xs).filter(x => !x.j || !estAJouer(x.j)), lies }; }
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

  // ---------- affichage ----------
  const dateFr = d => (d ? new Date(d + "T12:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short", ...(d.slice(0, 4) !== String(new Date().getFullYear()) ? { year: "numeric" } : {}) }) : "");
  const vTxt = v => (/^\d\S*$/.test(v) ? "v" + v : v);
  const bt = (act, t, plein, plus = "") => `<button class="btn small ${plein ? "" : "ghost"}" data-dact="${act}" ${plus}>${t}</button>`;
  const lien = (u, t) => (lienSur(u) ? `<a class="lien" href="${esc(u)}" target="_blank" rel="noopener noreferrer">${t}</a>` : "");
  const liens = x => { const i = x.k.i || cleItch(x.e.url); return [i ? lien(`https://${i.split("/")[0]}.itch.io/${i.split("/")[1]}`, "itch.io") : "", x.k.pa || x.e.pa ? lien(`https://www.patreon.com/${encodeURIComponent(x.k.pa || x.e.pa)}`, "Patreon") : "", x.k.st ? lien(`https://store.steampowered.com/app/${+x.k.st}/`, x.bientotSteam ? "Steam (à venir)" : "Steam") : "", x.id.startsWith("v:") ? lien(`https://vndb.org/${x.id.slice(2)}`, "VNDB") : "", !i && x.e.url && !/patreon\.com/.test(x.e.url) ? lien(x.e.url, "Page") : ""].filter(Boolean).join(" · "); };
  const image = x => (lienSur(x.k.img) ? `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(x.k.img)}" alt="" onerror="this.remove()">` : "");
  const btNote = x => bt("noter", x.n != null ? `★ ${fmt(x.n)}/10` : "☆ Noter");
  const etatV = x => {
    const la = x.v ? `<b>${esc(vTxt(x.v[0]))}</b>${x.v[1] ? ` (${dateFr(x.v[1])})` : ""}` : "";
    return `${x.e.vj ? `Tu as joué à la <b>${esc(vTxt(x.e.vj))}</b>` : x.e.vjd ? `Joué le ${dateFr(x.e.vjd)}` : "Pas encore joué"}${la ? ` · actuelle : ${la}` : x.maj ? ` · mis à jour le ${dateFr(x.maj)}` : " · version actuelle inconnue"}${x.k.fini ? " · <b>jeu terminé</b>" : x.k.arret ? " · développement arrêté" : ""}`;
  };
  const btCr = x => (x.cr ? `<button class="lien crD" data-dact="voirCr" title="Voir tous ses jeux">${esc(x.cr)}</button>` : "");
  const btAJ = x => bt("ajouer", voulu(x) ? "♥ À jouer" : "♡ À jouer", false, `aria-pressed="${voulu(x)}" title="${voulu(x) ? "Retirer de" : "Mettre dans"} Mes jeux > À jouer"`);
  // Jeux mis dans « À jouer », suivis ou non (demandes de Gaylor, 26/12/2026) : montrés dans Mes jeux 18+, nouvelles versions d'abord ; pas de note prévue, donc jamais classés parmi les jeux Steam
  const aJouer = xs => xs.filter(x => x.e.aj && x.e.s !== "non").sort((a, b) => !!b.neuf - !!a.neuf || (b.maj || "").localeCompare(a.maj || ""));
  const carteAJ = x => `<li class="card cs cj" data-did="${esc(x.id)}"><button class="thumb ouvreD" data-dact="fiche" aria-label="Fiche de ${esc(x.titre)}">${image(x)}<span class="ph">${esc((x.titre || "?")[0])}</span></button>
    <div class="body"><button class="titreS" data-dact="fiche">${esc(x.titre)} <span class="badge gray">en développement</span>${x.neuf ? ` <span class="badge st">${x.neuf === "maj" ? "mis à jour" : "nouvelle version"}</span>` : ""}</button><div class="sub">${esc(x.cr)}</div><div class="sub">${etatV(x)}</div>${x.n != null ? `<div class="sub">Ta note : ★ ${fmt(x.n)}/10</div>` : ""}
      <div class="actsS">${bt("ajour", x.v ? `✓ Joué à la ${esc(vTxt(x.v[0]))}` : "✓ J'y ai joué", true)}${bt("ajouer", "Retirer")}<button class="btn small ghost plusS" data-dact="fiche" aria-label="Plus">⋯</button></div></div></li>`;
  function ligneD(x) {
    return `<li class="lrow" data-did="${esc(x.id)}"><span class="jeuL"><button class="mini ouvreD" data-dact="fiche" aria-label="Voir la fiche de ${esc(x.titre)}"><span>${esc((x.titre || "?")[0])}</span>${image(x)}</button><span><button class="titreD" data-dact="fiche">${esc(x.titre)}</button>${x.neuf ? ` <span class="badge st">${x.neuf === "maj" ? "mis à jour" : "nouvelle version"}</span>` : ""}
      <span class="sub">${[btCr(x), liens(x)].filter(Boolean).join(" · ")}</span><span class="sub">${etatV(x)}</span></span></span>
      <span class="lacts">${x.neuf || !x.e.vj && !x.e.vjd ? bt("ajour", x.v ? `✓ Joué à la ${esc(vTxt(x.v[0]))}` : "✓ J'y ai joué", !!x.neuf) : ""}${x.e.s === "suivi" ? btAJ(x) : ""}${btNote(x)}${bt("version", "✎ Version")}${bt("retirer", "✕", false, 'title="Ne plus suivre" aria-label="Ne plus suivre"')}</span></li>`;
  }
  function carteD(x) {
    const suivi = x.e.s === "suivi", k = x.k;
    return `<li class="av${suivi ? " on" : ""}" data-did="${esc(x.id)}"><button class="thumb ouvreD" data-dact="fiche" aria-label="Voir la fiche de ${esc(x.titre)}">${image(x)}<span class="ph">${esc((x.titre || "?")[0])}</span></button>
      <div class="avT"><button class="titreD" data-dact="fiche">${esc(x.titre)}</button><div class="sub">${btCr(x)}</div>
      <div class="sub">${[(k.gi || k.g || []).slice(0, 3).map(g => GENRES[g] || esc(g)).join(", "), k.n && k.v >= 5 ? `<b>${dec1(k.n)}</b>/10 sur VNDB (${k.v} votes)` : ""].filter(Boolean).join(" · ")}</div>
      <div class="sub">${[x.v ? `<b>${esc(vTxt(x.v[0]))}</b>` : "", x.maj ? `mis à jour le ${dateFr(x.maj)}` : "", k.fini ? "terminé" : k.arret ? "arrêté" : ""].filter(Boolean).join(" · ")}</div><div class="sub">${liens(x)}</div></div>
      <div class="lacts devA">${bt("suivre", suivi ? "★ Suivi" : "☆ Suivre", suivi)}${btAJ(x)}${btNote(x)}${suivi ? "" : bt("non", "✕", false, 'title="Pas pour moi" aria-label="Pas pour moi"')}</div></li>`;
  }
  const dec1 = n => Number(n).toFixed(1).replace(".", ",");
  const sec = (t, aide, l, f) => (l.length ? `<h2 class="jour">${t} <span class="hint">${aide || l.length}</span></h2>${f(l)}` : "");
  const lignes = l => `<ul class="plain">${l.map(ligneD).join("")}</ul>`, grille = l => `<ol class="avG">${l.map(carteD).join("")}</ol>`;
  const parNom = (a, b) => a.titre.localeCompare(b.titre, "fr");
  function rendreSuivis(xs, cr) {
    const nq = plat(D.q), ok = x => !nq || [x.titre, x.autre, x.cr].some(t => plat(t).includes(nq));
    const s = xs.filter(x => x.e.s === "suivi" && ok(x)), neufs = s.filter(x => x.neuf).sort((a, b) => (b.maj || "").localeCompare(a.maj || "")), joues = s.filter(x => !x.neuf && (x.e.vj || x.e.vjd)).sort(parNom), jamais = s.filter(x => !x.neuf && !x.e.vj && !x.e.vjd).sort(parNom);
    const autres = xs.filter(x => !x.e.s && x.k.id && ok(x) && clesCr(x).some(c => cr.has(c))).sort((a, b) => (b.maj || "").localeCompare(a.maj || ""));
    const notes = xs.filter(x => x.e.n != null && x.e.s !== "suivi" && ok(x)).sort((a, b) => b.e.n - a.e.n);
    const trouves = nq ? xs.filter(x => !x.e.s && x.k.id && ok(x) && !autres.includes(x)).slice(0, 12) : [], non = xs.filter(x => x.e.s === "non" && ok(x)).sort(parNom);
    const puces = [...cr].sort((a, b) => a[1].t.localeCompare(b[1].t, "fr")).map(([c, e]) => `<span class="chip on" data-dcr="${esc(c)}"><button class="lien" data-dact="voirCr">${esc(e.t)}</button> <button class="lien" data-dact="cr" aria-label="Ne plus suivre ${esc(e.t)}">✕</button></span>`).join("");
    return sec("Du nouveau à tester", "", neufs, lignes) + sec("À jour", "", joues, lignes) + sec("Pas encore joués", "", jamais, lignes) + (nq ? sec("Dans le catalogue", "", trouves, grille) : "") +
      sec("Autres jeux de tes créateurs", "", autres.slice(0, 24), grille) + sec("Notés, pas suivis", "", notes, lignes) + (puces && !nq ? `<h2 class="jour">Créateurs suivis <span class="hint">${cr.size}</span></h2><div class="chips">${puces}</div>` : "") +
      (non.length ? `<details class="bloc"><summary>${non.length} jeu(x) « pas pour moi »</summary><ul class="plain">${non.map(x => `<li class="lrow" data-did="${esc(x.id)}">${esc(x.titre)}<span class="lacts">${bt("retablir", "Rétablir")}</span></li>`).join("")}</ul></details>` : "") ||
      `<p class="empty">Tu ne suis encore aucun jeu. Touche « ☆ Suivre » dans itch.io ou Patreon, ou ajoute-le à la main.</p>`;
  }
  function rendreCreateurs(xs, cr) {
    const nq = plat(D.q), l = createurs(xs).filter(c => !nq || plat(c.nom).includes(nq) || c.jeux.some(x => plat(x.titre).includes(nq)));
    return [l.length, `<ul class="plain">${l.slice(0, D.limite).map((c, i) => { const on = [...c.cles].some(k => cr.has(k)); return `<li class="lrow" data-dcp="${esc(c.pa)}"><span class="jeuL"><button class="mini ouvreD" data-dact="voirCr" aria-label="Voir les jeux de ${esc(c.nom)}"><span>${esc(c.nom[0] || "?")}</span>${image(c.jeux[0])}</button><span><button class="titreD" data-dact="voirCr"><span class="muted">${i + 1}.</span> ${esc(c.nom)}</button><span class="sub">${c.jeux.slice(0, 3).map(x => esc(x.titre) + (x.k.n && x.k.v >= 5 ? ` (${dec1(x.k.n)})` : "")).join(", ")}${c.jeux.length > 3 ? ` et ${c.jeux.length - 3} autre${c.jeux.length > 4 ? "s" : ""}` : ""}</span><span class="sub">${c.votes} votes sur VNDB${c.maj ? ` · dernière sortie le ${dateFr(c.maj)}` : ""}</span></span></span><span class="lacts">${lien(`https://www.patreon.com/${encodeURIComponent(c.pa)}`, "Patreon")}${bt("suivreCr", on ? "★ Suivi" : "☆ Suivre", on)}</span></li>`; }).join("")}</ul>`];
  }
  // Tous les jeux connus d'un créateur (itch.io et Patreon), les plus populaires d'abord
  const jeuxDe = (xs, cles) => xs.filter(x => clesCr(x).some(c => cles.has(c))).sort((a, b) => (b.k.v || 0) - (a.k.v || 0) || (a.k.p || 1e9) - (b.k.p || 1e9) || (b.maj || "").localeCompare(a.maj || ""));
  function rendreCreateur(xs, cr) {
    const c = D.createur, l = jeuxDe(xs, c.cles), pa = c.pa || (l.find(x => x.k.pa) || { k: {} }).k.pa, it = (l.find(x => x.k.i) || { k: {} }).k.i, on = [...c.cles].some(k => cr.has(k));
    return `<button class="btn small ghost" data-dact="retourCr">‹ Retour</button><div class="crTete"><h2>${esc(c.nom)}</h2>${bt("suivreIci", on ? "★ Suivi" : "☆ Suivre", on)}<span class="sub">${[pa ? lien(`https://www.patreon.com/${encodeURIComponent(pa)}`, "Patreon") : "", it ? lien(`https://${it.split("/")[0]}.itch.io/`, "itch.io") : ""].filter(Boolean).join(" · ")}</span></div>
      <p class="meta">${l.length ? `${l.length} jeu${l.length > 1 ? "x" : ""} dans Dig` : "Aucun de ses jeux n'est dans Dig : pas trouvés sur VNDB ni parmi les plus populaires d'itch.io, ou écartés."}</p>${l.length ? grille(l) : ""}`;
  }

  // Fiche détaillée ; description complète et captures demandées à VNDB à l'ouverture
  const details = new Map(), sansBB = t => String(t || "").replace(/\[spoiler\][\s\S]*?\[\/spoiler\]/gi, "").replace(/\[from [\s\S]*$/i, "").replace(/\[\/?[a-z]+(=[^\]]*)?\]/gi, "").trim();
  function fiche(x) {
    const k = x.k, d = details.get(x.id) || {}, suivi = x.e.s === "suivi", dlg = $("#ficheDlg"), haut = dlg.open ? dlg.scrollTop : 0;
    const texte = sansBB(d.r) || (k.st && S.desc && S.desc.get(k.st)) || k.r || "", gr = [...new Set([...(k.gi || []).map(g => GENRES[g] || g), ...(k.g || []).map(g => GENRES[g] || g)])];
    $("#ficheCorps").innerHTML = `<div class="ficheD" data-did="${esc(x.id)}" data-devf><div class="grandeD">${lienSur(d.vue || k.img) ? `<img referrerpolicy="no-referrer" src="${esc(d.vue || k.img)}" alt="" onerror="this.remove()">` : ""}<span>${esc((x.titre || "?")[0])}</span></div>
      ${(d.sc || []).length ? `<div class="capsD">${[k.img, ...d.sc].filter(lienSur).map(u => `<button data-dact="image" data-v="${esc(u)}" aria-label="Agrandir l'image"${u === (d.vue || k.img) ? ' class="on"' : ""}><img loading="lazy" referrerpolicy="no-referrer" src="${esc(u.replace("/sf/", "/sf.t/"))}" alt=""></button>`).join("")}</div>` : ""}
      <h3>${esc(x.titre)}${x.neuf ? ` <span class="badge st">${x.neuf === "maj" ? "mis à jour" : "nouvelle version"}</span>` : ""}</h3><div class="sub">${[btCr(x), liens(x)].filter(Boolean).join(" · ")}</div>
      <p>${etatV(x)}</p>${k.n && k.v >= 5 ? `<div class="sub"><b>${dec1(k.n)}</b>/10 sur VNDB (${k.v} votes)</div>` : ""}${k.p ? `<div class="sub">n° ${k.p} des jeux 18+ populaires sur itch.io</div>` : ""}${k.d ? `<div class="sub">Première sortie : ${dateFr(k.d.length === 10 ? k.d : "") || esc(k.d)}</div>` : ""}${(k.pf || []).length ? `<div class="sub">${k.pf.map(p => ({ windows: "Windows", osx: "Mac", linux: "Linux", android: "Android", html: "Navigateur" })[p] || esc(p)).join(", ")}</div>` : ""}
      ${texte ? `<p class="texteD"><span class="badge gray">EN</span> ${esc(texte)}</p>` : ""}${gr.length ? `<div class="alltags">${gr.map(g => `<span class="tag">${esc(g)}</span>`).join("")}</div>` : ""}
      ${Captures.joue(x) ? Captures.bande(x.j || x.id) : ""}<div class="lacts">${x.neuf ? bt("ajour", x.v ? `✓ Joué à la ${esc(vTxt(x.v[0]))}` : "✓ J'y ai joué", true) : ""}${bt("suivre", suivi ? "★ Suivi" : "☆ Suivre", suivi && !x.neuf)}${x.e.s === "non" ? "" : btAJ(x)}${suivi ? bt("version", "✎ Version") : ""}${btNote(x)}${suivi ? "" : x.e.s === "non" ? bt("retablir", "Rétablir") : bt("non", "Pas pour moi")}</div></div>`;
    if (!dlg.open) dlg.showModal(); dlg.scrollTop = haut; Captures.peupler();
    if (!details.has(x.id) && x.id.startsWith("v:")) {
      details.set(x.id, {});
      fetch("https://api.vndb.org/kana/vn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filters: ["id", "=", x.id.slice(2)], fields: "description,screenshots.url", results: 1 }) }).then(r => (r.ok ? r.json() : Promise.reject())).then(r => {
        const v = r.results[0] || {}; details.set(x.id, { r: v.description, sc: (v.screenshots || []).map(s => s.url).slice(0, 12) }); rafraichir();
      }).catch(() => details.delete(x.id));
    }
  }
  function rafraichir() { const f = $("#ficheCorps [data-devf]"), x = f && $("#ficheDlg").open && D.parId.get(f.dataset.did); if (x) fiche(x); }
  function rendre() {
    const onglet = $("#ongletDev"); if (!onglet) return;
    onglet.hidden = S.monde !== "adultes";
    if (onglet.hidden) { if ($("#dev").classList.contains("on")) $('#tabs [data-tab="aujourdhui"]').click(); Captures.rendre(); return; }
    const xs = D.xs = tous(), cr = suivisCr(D.etat), nb = xs.filter(x => x.neuf).length; D.parId = new Map(xs.map(x => [x.id, x]));
    $("#nbDev").textContent = nb || ""; rafraichir(); Captures.rendre();
    const sig = JSON.stringify(xs.filter(x => x.e.aj || x.j && x.e.s === "suivi").map(x => [x.id, x.neuf, x.v, x.e.vj, x.k.img, x.e.aj, x.j])); if (S.pret && sig !== D.sigAJ) { D.sigAJ = sig; renderPile(); }
    if (!$("#dev").classList.contains("on")) return;
    $("#devVues").innerHTML = [["suivis", `Suivis${nb ? ` · ${nb}` : ""}`], ["itch", "itch.io"], ["patreon", "Patreon"], ["createurs", "Créateurs"]].map(([v, t]) => `<button data-dvue="${v}" class="${D.vue === v ? "on" : ""}" aria-pressed="${D.vue === v}">${t}</button>`).join("");
    const t = TRIS[D.vue], genres = D.vue === "itch" ? Object.keys(GENRES).filter(g => D.cat.some(k => k.p && (k.gi || k.g || []).includes(g))) : [];
    $("#devFiltres").innerHTML = D.vue === "suivis" ? bt("ajouter", "+ Ajouter à la main") : t ? Object.entries(t).map(([c, [n]]) => `<button class="chip${D.tri === c ? " on" : ""}" data-dtri="${c}">${n}</button>`).join("") + (genres.length ? `<select id="devGenre" aria-label="Genre"><option value="">Tous les genres</option>${genres.map(g => `<option value="${g}"${D.genre === g ? " selected" : ""}>${GENRES[g]}</option>`).join("")}</select>` : "") + `<button class="chip${D.sansSteam ? " on" : ""}" data-dsteam>Pas encore sur Steam</button>` : "";
    let n = 0, html, info = "";
    if (D.createur) { $("#devFiltres").innerHTML = $("#devInfo").innerHTML = ""; $("#devCherche").hidden = $("#moreDev").hidden = true; $("#devListe").innerHTML = rendreCreateur(xs, cr); return; }
    $("#devCherche").hidden = false;
    if (!D.pret && !D.cat.length) html = `<p class="empty">${D.m ? "Chargement…" : `Cette liste est privée : <button class="lien" data-dact="connexion">connecte-toi</button> pour la voir.`}</p>`;
    else if (!D.cat.length && D.vue !== "suivis") html = `<p class="empty">Le robot n'a pas encore rempli cette liste.</p>`;
    else if (D.vue === "suivis") html = rendreSuivis(xs, cr);
    else if (D.vue === "createurs") { [n, html] = rendreCreateurs(xs, cr); info = `Créateurs de jeux 18+ ayant un Patreon, classés par votes sur VNDB (surtout des visual novels). Patreon ne donne pas accès à son propre classement ; <a class="lien" href="https://graphtreon.com/top-patreon-creators/adult-games" target="_blank" rel="noopener noreferrer">Graphtreon</a> le montre par nombre d'abonnés.`; }
    else { const l = selection(xs, D.vue, D.tri, { genre: D.vue === "itch" ? D.genre : "", sansSteam: D.sansSteam, q: D.q }); n = l.length; html = n ? grille(l.slice(0, D.limite)) : `<p class="empty">Aucun jeu ne correspond.</p>`; const nt = D.q ? 0 : xs.filter(x => x.n != null && x.e.s !== "non" && (D.vue === "itch" ? x.k.p || x.k.pn : x.k.pa)).length; info = `${n} jeux${nt ? ` · ${nt} déjà noté${nt > 1 ? "s" : ""}, à retrouver dans Suivis ou Mes jeux` : ""} · ${D.vue === "itch" ? "classement de popularité d'itch.io, sans note ; seuls les jeux gratuits y sont encore listés" : "jeux dont le créateur a un Patreon, d'après VNDB"}`; }
    $("#devInfo").innerHTML = info; $("#devListe").innerHTML = html; $("#moreDev").hidden = n <= D.limite;
  }

  // ---------- actions ----------
  const auj = () => new Date().toLocaleDateString("sv-SE");
  function ecrire(cle, e, msg, plus) {   // plus : annule aussi ce qui a changé côté Steam
    const avant = D.etat[cle] || null, poser = v => { D.etat = { ...D.etat }; if (v) D.etat[cle] = v; else delete D.etat[cle]; cacher(); rendre(); return D.m ? D.m.ecrireEtats("dev", { [cle]: v }).catch(err => toast("Non enregistré : " + (err.message || err))) : Promise.resolve(); };
    if (!D.m) return toast("Connecte-toi pour enregistrer");
    poser(e ? { ...e, maj: Date.now() } : null); if (msg) toast(msg, () => { poser(avant); if (plus) plus(); });
  }
  const maj = (x, c, msg, plus) => ecrire(x.cle, { ...x.e, t: x.autre || x.titre, ...(x.cr ? { cr: x.cr } : {}), ...c }, msg, plus);
  // Le jeu Steam quitte « À jouer » : son double aussi. Rend de quoi annuler
  function oublierAJ(j) {
    const x = D.m && tous().find(x => x.j === j && x.e.aj); if (!x) return null;
    const avant = D.etat[x.cle]; ecrire(x.cle, { ...avant, aj: null }); return () => ecrire(x.cle, avant);
  }
  // Règle absolue : aucun titre évoquant des personnages mineurs. Copie exacte de `evoque_mineurs` (fetch_dev.py), vérifiée par tests/test_dev.py. Ne jamais assouplir
  const MINEURS = /\b(lolis?|lolicon|shotas?|shotacon|under-?age\w*|minors|teens?|teenage\w*|child(ren)?|kids?|preteens?|schoolgirls?|schoolboys?|kindergart\w*)\b|\b(high|middle|elementary|primary|junior|boarding)[- ]?(high )?school|\b1[0-7][- ]?(years?[- ]old|yo|y\/o)\b/i;
  const SCOLAIRE = /\b(schools?|students?|classmates?|pupils?)\b/i;
  const ADULTES = /\b(college|universit\w*|campus)\b/i;
  const SANS_DANGER = /no (minors|lolis?|child\w*|underage)|(not|isn't) (for|suitable for|intended for) (minors|children|kids|teens)|childhood|(minors|children|kids) (are )?(not|prohibited|forbidden|should)/gi;
  const TAGS_CONTRAIRES = /\(non-loli\)$|^(heroine|hero|protagonist) with children$/i;
  function evoqueMineurs(tags, texte) {
    const propre = String(texte || "").replace(SANS_DANGER, " "), noms = tags.filter(t => !TAGS_CONTRAIRES.test(t)).map(t => t.replace(SANS_DANGER, " "));
    if (noms.some(t => MINEURS.test(t)) || MINEURS.test(propre)) return true;
    return [...noms, propre].some(t => SCOLAIRE.test(t)) && ![...tags, texte || ""].some(t => ADULTES.test(t));
  }
  // Recherche sur VNDB (API officielle), déjà filtrée : { l: jeux, ecartes: nombre, exact: le titre cherché est-il écarté }
  async function chercherVN(q) {
    if (evoqueMineurs([], q)) return { l: [], ecartes: 1, refuses: [q], exact: true };
    const r = await fetch("https://api.vndb.org/kana/vn", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ filters: ["search", "=", q], sort: "searchrank", fields: "title,aliases,released,description,developers.name,tags.name,tags.rating,image.url", results: 12 }) });
    if (!r.ok) throw new Error("VNDB ne répond pas"); const l = (await r.json()).results, non = new Set(l.filter(v => evoqueMineurs(v.tags.filter(t => t.rating > 0).map(t => t.name), [v.title, ...(v.aliases || []), v.description || ""].join(" ")))), p = plat(q);
    return { l: l.filter(v => !non.has(v)).map(v => ({ id: "v:" + v.id, t: v.title, d: (v.released || "").slice(0, 4), cr: ((v.developers || [])[0] || {}).name || "", img: v.image && v.image.url })), ecartes: non.size, refuses: [...non].flatMap(v => [v.title, ...(v.aliases || [])]), exact: p.length > 3 && [...non].some(v => [v.title, ...(v.aliases || [])].some(t => plat(t).startsWith(p))) };
  }
  function dialogue(x) {   // x null : ajout à la main
    const d = $("#devDlg"), v = (id, t) => { $("#" + id).value = t || ""; };
    D.demande = x; $("#devTitre").textContent = x ? x.titre : "Ajouter un jeu en développement"; $("#devMain").hidden = !!x;
    v("devNom"); v("devCr"); v("devUrl", x && x.e.url); v("devVj", x && x.e.vj); v("devVm", x && x.e.vm); $("#devVm").placeholder = x && x.v ? x.v[0] : "inconnue";
    $("#devDern").hidden = !(x && x.v); if (x && x.v) $("#devDern").textContent = `Je suis à jour (${vTxt(x.v[0])})`;
    d.returnValue = ""; d.showModal(); (x ? $("#devVj") : $("#devNom")).focus();
  }
  async function valider() {
    const x = D.demande, l = id => $("#" + id).value.trim(), vj = l("devVj"), vm = l("devVm"), url = l("devUrl");
    if (url && !lienSur(url)) return toast("Le lien doit commencer par https://");
    const c = { s: "suivi", vj: vj || null, vjd: vj ? (x && x.e.vj === vj && x.e.vjd) || auj() : null, vm: vm || null, vmd: vm ? (x && x.e.vm === vm && x.e.vmd) || auj() : null, url: url || null };
    if (x) maj(x, c, `${x.titre} : suivi`);
    else { const t = l("devNom"); if (!t) return toast("Il manque le nom du jeu"); if ((await chercherVN(t).catch(() => ({ exact: evoqueMineurs([], t) }))).exact) { $("#devDlg").close(); return toast("Pas ajouté : ce jeu évoque des personnages mineurs"); } const i = cleItch(url); ecrire(i ? "i:" + i : "x:" + plat(t), { t, cr: l("devCr"), ...c }, `${t} : suivi`); }
    $("#devDlg").close();
  }
  function voirCreateur(nom, cles, pa) { D.createur = { nom, pa: pa || null, cles: new Set([...cles].filter(Boolean)) }; if ($("#ficheDlg").open) $("#ficheDlg").close(); if (!$("#dev").classList.contains("on")) $("#ongletDev").click(); rendre(); scrollTo(0, 0); }
  function action(b) {
    const act = b.dataset.dact;
    if (act === "connexion") return $("#cloudBtn").click();
    if (act === "ajouter") return D.m ? dialogue(null) : toast("Connecte-toi pour enregistrer");
    const puce = b.closest("[data-dcr]"), c = b.closest("[data-dcp]");
    if (act === "retourCr") { D.createur = null; return rendre(); }
    if (act === "suivreIci") { const o = D.createur, deja = [...o.cles].filter(k => D.etat["c:" + k]); return deja.length ? deja.forEach(k => ecrire("c:" + k, null, `${o.nom} : plus suivi`)) : ecrire("c:" + plat(o.nom), { s: "suivi", t: o.nom, ...(o.pa ? { pa: o.pa } : {}) }, `${o.nom} : suivi`); }
    if (act === "voirCr") {
      const p = b.closest("[data-did]"), x = p && D.parId.get(p.dataset.did), e = puce && D.etat["c:" + puce.dataset.dcr], o = c && createurs(D.xs).find(o => o.pa === c.dataset.dcp);
      if (x) return voirCreateur(x.cr, clesCr(x), x.k.pa); if (e) return voirCreateur(e.t, [puce.dataset.dcr, plat(e.t), plat(e.pa)], e.pa); if (o) return voirCreateur(o.nom, o.cles, o.pa); return;
    }
    if (puce) return ecrire("c:" + puce.dataset.dcr, null, "Créateur retiré");
    if (c) {
      const o = createurs(D.xs).find(o => o.pa === c.dataset.dcp), deja = [...o.cles].filter(k => D.etat["c:" + k]);
      return deja.length ? deja.forEach(k => ecrire("c:" + k, null, `${o.nom} : plus suivi`)) : ecrire("c:" + plat(o.nom), { s: "suivi", t: o.nom, pa: o.pa }, `${o.nom} : suivi`);
    }
    const p = b.closest("[data-did]"), x = p && D.parId.get(p.dataset.did); if (!x) return;
    if (act === "fiche") return fiche(x);
    if (act === "image") { details.set(x.id, { ...details.get(x.id), vue: b.dataset.v }); return fiche(x); }
    if (act === "suivre") return x.e.s === "suivi" ? maj(x, { s: null }, `${x.titre} : plus suivi`) : D.m ? dialogue(x) : toast("Connecte-toi pour enregistrer");
    if (act === "version") return dialogue(x);
    if (act === "ajour") return maj(x, { s: "suivi", vj: x.v ? x.v[0] : null, vjd: auj(), aj: null }, `${x.titre} : ${x.v ? vTxt(x.v[0]) + " jouée" : "joué"}${x.e.s === "suivi" ? "" : ", ajouté à tes suivis"}`, x.j && quitterAJouer(x.j));
    if (act === "ajouer") { const on = voulu(x); return maj(x, { aj: on ? null : true }, `${x.titre} : ${on ? "retiré d'À jouer" : "dans Mes jeux > À jouer"}`, on && x.j && quitterAJouer(x.j)); }
    if (act === "retirer") return maj(x, { s: null }, `${x.titre} : plus suivi`);
    if (act === "non") return maj(x, { s: "non", aj: null }, `${x.titre} : pas pour moi`);
    if (act === "retablir") return maj(x, { s: null }, `${x.titre} : rétabli`);
    if (act === "noter") return noter(x);
  }
  function noter(x) {
    if (x.j) return demanderNote(x.j, false, { titre: x.titre, note: x.n, ok: n => noterSteam(x.j, n) });   // une seule note pour les deux
    return demanderNote(x.id, false, { titre: x.titre, note: x.n, notes: D.xs.filter(y => y !== x && y.e.n != null).map(y => ({ title: y.titre, note: y.e.n })), ok: n => maj(x, { n }, `${x.titre} noté ${n}/10`) });
  }

  // ---------- données ----------
  const cacher = () => Coffre.ecrire(CACHE, { robot: D.robot, etat: D.etat, cat: D.cat, catMaj: D.catMaj });
  async function catalogue() {
    if (!D.robot || D.catMaj === D.robot.maj) return;
    try { const p = await D.m.lirePaquet("dev_catalogue"); if (p) { D.cat = p.donnees; D.catMaj = p.maj; cacher(); rendre(); } } catch (e) { toast("Jeux en développement indisponibles : " + (e.message || e)); }
  }
  function ouvrir(m) {
    if (D.suivi) return;
    D.m = m; const recu = new Set();
    D.suivi = m.suivreMedia("dev", (quoi, v) => {
      if (quoi === "erreur") return toast("Jeux en développement : " + v);
      if (quoi === "robot") { D.robot = v; catalogue(); }
      if (quoi === "etat") D.etat = (v && v.series) || {};
      recu.add(quoi); if (recu.size === 3) { D.pret = true; cacher(); }
      rendre();
    });
  }
  function fermer() { if (D.suivi) D.suivi(); Object.assign(D, VIDE(), { suivi: null, m: null }); Coffre.effacer(CACHE); rendre(); }
  function init() {
    Coffre.lire(CACHE).then(c => { if (c && !D.suivi) { Object.assign(D, c, { pret: true }); rendre(); } });
    document.addEventListener("click", e => { const b = e.target.closest("[data-dact]"); if (b) action(b); });
    $("#dev").addEventListener("click", e => {
      const v = e.target.closest("[data-dvue]"), t = e.target.closest("[data-dtri]"), s = e.target.closest("[data-dsteam]");
      if (e.target.id === "moreDev") { D.limite += PAS; return rendre(); }
      if (!v && !t && !s) return; D.limite = PAS;
      if (v) { D.createur = null; D.vue = v.dataset.dvue; D.tri = "p"; } if (t) D.tri = t.dataset.dtri; if (s) D.sansSteam = !D.sansSteam; rendre();
    });
    $("#dev").addEventListener("change", e => { if (e.target.id === "devGenre") { D.genre = e.target.value; D.limite = PAS; rendre(); } });
    $("#devCherche").addEventListener("input", e => { D.q = e.target.value; D.limite = PAS; rendre(); });
    $("#devDern").addEventListener("click", () => { $("#devVj").value = D.demande.v[0]; valider(); });
    $("#devDlg form").addEventListener("submit", e => { if (e.submitter && e.submitter.value === "cancel") return; e.preventDefault(); valider(); });
    rendre();
  }
  return { init, ouvrir, fermer, rendre, fiche, noter, evoqueMineurs, chercherVN, comparer, actuelle, nouveau, fusion, createurs, jeuxDe, selection, aJouer, pourPile, oublierAJ, carteAJ, etatV, bt, vTxt, D };
})();
if (typeof module !== "undefined") module.exports = Dev;
