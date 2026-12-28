/* Dig — séries : Découvrir / Suivi / Mes séries. Données privées (Firestore, une fois connecté) :
   dig/serie_liste = import du sheet ; dig/serie, serie_catalogue, serie_index = robot (IMDb + TVmaze) ;
   dig/serie_etat = actions, une entrée par série. `vu` = dernière saison entièrement vue.
   Fiche courte k : {id,t titre,a année,g genres,n note,v votes,c score,m mini,sa saisons,ep épisodes,img,l langue,p pays,ch chaîne,d début,et état,r résumé,u lien,w popularité,th thèmes,
   fs fin de saison = [saison, date du dernier épisode, 0 connue | 1 estimée | 2 inconnue | 3 au moins, épisodes sortis, prévus]}
   Animés, en plus : fi 1 = film, tf titre français, mn/mv note MyAnimeList des étapes à voir, se = étapes dans l'ordre de sortie
   [id MyAnimeList, titre, 's' saison ou 'f' film, saison, partie, date, note, votes, image, épisodes, 1 = histoire à part]. `vm` = dernière étape vue. */
// ---------- goûts communs aux séries, animés et films ----------
// Même règle que les jeux (Scoring) : part × goûts + (1 − part) × public. Un seul profil appris de TOUTES ses notes (24/12/2026 : mieux
// pour les films, 0,17 -> 0,31, et pour les séries, 0,45 -> 0,48). Étiquettes = thèmes du robot (k.th : Wikipédia et Wikidata, « @ » devant
// les créateurs) + chacun de leurs mots (« · » devant), présents dans 5 titres au moins. Rien sous 20 notes.
// Copies locales des catalogues (affichage immédiat à l'ouverture) : IndexedDB, car localStorage est limité à 5 Mo pour tout le site
const Coffre = (() => {
  const ouvrir = () => new Promise((ok, non) => { const r = indexedDB.open("pioche.cache", 1); r.onupgradeneeded = () => r.result.createObjectStore("c"); r.onsuccess = () => ok(r.result); r.onerror = () => non(r.error); });
  let base = null;
  const faire = async (mode, f) => { const b = await (base = base || ouvrir()); return new Promise((ok, non) => { const t = b.transaction("c", mode), q = f(t.objectStore("c")); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => non(t.error); }); };
  const vieux = cle => { try { const v = localStorage.getItem(cle); localStorage.removeItem(cle); return v && JSON.parse(v); } catch { return null; } };   // ancienne copie
  return {
    async lire(cle) { const v = vieux(cle); if (v) { this.ecrire(cle, v); return v; } try { return await faire("readonly", c => c.get(cle)); } catch { return null; } },
    ecrire(cle, v) { return faire("readwrite", c => c.put(v, cle)).catch(() => {}); },
    effacer(cle) { try { localStorage.removeItem(cle); } catch {} return faire("readwrite", c => c.delete(cle)).catch(() => {}); },
  };
})();

// Lecture sûre d'un index de recherche : attend la connexion (la page s'ouvre d'abord sur la copie locale), ne reste jamais suspendue, réessaie une fois
async function lireIndex(D, nom, delai = 20000) {
  const pause = ms => new Promise(r => setTimeout(r, ms));
  for (let t = 0; !D.m; t += 200) { if (t >= delai) throw new Error("connexion trop longue"); await pause(200); }
  const essai = () => Promise.race([D.m.lirePaquet(nom), pause(delai).then(() => { throw new Error("délai dépassé"); })]);
  const p = await essai().catch(() => essai()); if (!p) throw new Error("index absent"); return p;
}
const attenteIndex = (D, attr) => (D.rate ? `Index de recherche indisponible pour l'instant. <button class="lien" ${attr}="chercher">Réessayer</button>` : "Chargement de l'index…");

const Gouts = (() => {
  const xs = {}, NOM = { serie: "série", anime: "animé", film: "film", manga: "manga", manga18: "webtoon", livre: "livre", bd: "BD" }, VIDES = new Set("television series shows show about set in the of on by and a based works american fiction with programs film films to from for an culture york city state related united states".split(" "));
  let G = null, cle = "", garde = {}, GM = {};   // GM : profils des mangas, à part
  const vu = x => x.s === "fini" || x.lu;   // lu : un manga compte dès qu'il est commencé
  const dec = (n, k = 1) => Number(n).toFixed(k).replace(".", ",");
  const mots = th => [...new Set(th.filter(t => t[0] !== "@").join(" ").replace(/\d{4}s?/g, " ").split(/[^a-zà-ÿ-]+/).filter(m => m.length > 2 && !VIDES.has(m)))].map(m => "·" + m);
  const etiquettes = k => { const th = (k.th || []).map(t => t.toLowerCase()); return [...th, ...mots(th)]; };
  const note = x => vu(x) && x.n != null && x.k && x.k.c;
  // listes = {média: titres}
  function apprendre(listes, Sc = Scoring) {
    const tous = Object.entries(listes).flatMap(([m, l]) => l.map(x => ({ m, x }))), d = tous.filter(o => note(o.x));
    if (d.filter(o => (o.x.k.th || []).length).length < 20) return null;
    const m = Sc.apprendre(d.map(({ x }) => ({ id: x.id, title: x.titre, note: x.n, tags: etiquettes(x.k) })), [], tous.filter(o => o.x.k && !note(o.x)).map(o => etiquettes(o.x.k)), { egal: true, min: 5 });
    // Public, média par média : un titre aussi bien noté que ceux qu'il regarde d'habitude vaut sa moyenne
    const ref = {}, media = new Map(d.map(o => [o.x.id, o.m]));
    for (const [n, l] of Object.entries(listes)) {
      const c = l.filter(x => vu(x) && x.k && x.k.c).map(x => x.k.ct || x.k.c); if (c.length < 5) continue;
      const moy = c.reduce((s, v) => s + v, 0) / c.length; ref[n] = { moy, ec: Math.sqrt(c.reduce((s, v) => s + (v - moy) ** 2, 0) / c.length) || 1 };
    }
    const g = { N: d.length, m, ref, media, Sc }, parId = new Map(d.map(o => [o.x.id, { ...o.x.k, c: o.x.k.ct || o.x.k.c }]));
    m.publics = m.tous.map(t => avis(parId.get(t.id), g, media.get(t.id)) ?? m.base);
    return g;
  }
  const avis = (k, g, media) => { const f = g.ref[media]; if (!f) return null; const z = (k.c - f.moy) / f.ec; return Math.max(1, g.m.base + g.Sc.ECART_PUBLIC * Math.max(-2, Math.min(2, z)) + 0.8 * Math.min(0, z + 2)); };   // nettement mal noté : descend vite
  function prevoir(x, g, media) {
    if (!g || !x.k || !x.k.c) return null;
    const p = avis(x.k, g, media); if (p == null) return null;
    return g.Sc.melanger(g.m, g.Sc.apports({ id: x.id, tags: etiquettes(x.k) }, g.m, p), p);
  }
  // Appelé à chaque affichage d'un média : ne recalcule que si une note ou un catalogue a changé, et prévient alors les autres onglets
  function predire(media, l) {
    if (["manga", "manga18", "livre", "bd"].includes(media)) return predireMangas(media, l);
    xs[media] = l;
    const c = JSON.stringify(Object.entries(xs).map(([m, l]) => [m, l.length, l.reduce((t, x) => t + ((x.k || {}).th || []).length, 0), l.filter(x => x.s === "fini").map(x => [x.id, x.n ?? null])]));
    if (c !== cle) {
      cle = c; G = apprendre(xs); garde = {};
      setTimeout(() => { for (const [m, o] of [["serie", Series], ["anime", Animes], ["film", typeof Films !== "undefined" && Films]]) if (o && m !== media && xs[m]) o.rendre(); if (typeof Mangas !== "undefined") Mangas.rendre(); });
    }
    const pv = garde[media] || (garde[media] = new Map());
    for (const x of l) { if (!pv.has(x.id) || pv.get(x.id).c !== (x.k || {}).c) pv.set(x.id, { c: (x.k || {}).c, p: prevoir(x, G, media) }); x.pv = pv.get(x.id).p; }
    return G;
  }
  // Mangas : leurs notes et celles des autres médias, dans un profil séparé, pour que les séries, animés et films ne changent pas.
  // Mesuré sur 35 notes : 0,17 avec les étiquettes MangaBaka (public seul 0,16 ; genres seuls -0,15). À remesurer vers 60 notes
  // Livres et BD : même principe, chacun le sien ; sans 5 titres lus dans le média, pas de note prévue (score public)
  // Les 18+ ont leur propre profil, appris de leurs seules notes (« manga18 »), comme les jeux
  function predireMangas(media, l) {
    const p = GM[media] || (GM[media] = {}), c = (media !== "manga18" ? cle : "") + JSON.stringify([l.length, l.filter(vu).map(x => [x.id, x.n ?? null])]);
    if (c !== p.cle) Object.assign(p, { cle: c, G: apprendre(media !== "manga18" ? { ...xs, [media]: l } : { [media]: l }), garde: new Map() });
    for (const x of l) { const c1 = (x.k || {}).c; if (!p.garde.has(x.id) || p.garde.get(x.id).c !== c1) p.garde.set(x.id, { c: c1, p: prevoir(x, p.G, media) }); x.pv = p.garde.get(x.id).p; }
    return p.G;
  }
  // Pourquoi l'avis du public n'est pas la note affichée par IMDb ou MyAnimeList (question de Gaylor)
  function publicTxt(k, p, manga) {
    const mal = !!(k.se && k.mn), brute = mal ? k.mn : k.nr || k.n, votes = mal ? k.mv : k.v, suite = mal ? k.ct && Math.abs(k.ct - k.c) > 0.001 : !!k.nr;
    if (!brute) return "";
    if (/^[slw]:/.test(k.id)) return `Avis du public : Hardcover ${dec(brute / 2, 2)}/5${suite ? " pour les tomes qu'il te reste à lire" : ""} → ${dec(k.c, 2)} sur 10 en tenant compte du nombre de notes → ${dec(p.public)} sur ton échelle de notes.`;
    if (k.src) return `Avis du public : MangaBaka ${dec(brute, 2)} → ${dec(p.public)} sur ton échelle de notes.`;
    return `Avis du public : ${mal || manga ? "MyAnimeList" : "IMDb"} ${dec(brute, 2)}${suite ? " pour ce qu'il te reste à voir" : ""} → ${dec(k.c, 2)} en tenant compte du nombre de votes (${Number(votes || 0).toLocaleString("fr-FR")}) → ${dec(p.public)} sur ton échelle de notes.`;
  }
  function expliquer(x, media) {
    const p = x.pv; if (!p) return "";
    const G = media ? (GM[media] || {}).G : G0();
    const pc = Math.round(p.part * 100), sg = v => (v >= 0 ? "+" : "−") + dec(Math.abs(v), 2), { a } = p, base = G.m.base, g = { tags: etiquettes(x.k) }, quoi = v => ` <span class="muted">(${NOM[G.media.get(G.m.tous[v.i].id)]})</span>`;
    const cites = [...a.plus, ...a.moins].filter(v => Math.abs(v.apport) >= 0.03).sort((v, w) => w.s - v.s), seul = G.Sc.pilier(a), autres = a.jeux - cites.reduce((s, v) => s + v.apport, 0);
    const malus = p.malus < -0.03 ? `<li><b class="moins">${sg(p.malus)}</b> très mauvaises notes du public</li>` : "";
    const li = (v, t) => `<li><b class="${v >= 0 ? "plus" : "moins"}">${sg(v)}</b> ${t}</li>`, tags = i => G.Sc.communs(g, i, G.m).filter(t => t[0] !== "·").slice(0, 4).map(t => `<span class="tag">${esc(t.replace("@", "de "))}</span>`).join(" ");
    return `<details class="explS"><summary>Pourquoi ${dec(p.prevu)} ?</summary><div class="expl"><p><b>${pc} %</b> tes goûts (<b>${dec(p.gouts)}</b>) + <b>${100 - pc} %</b> avis du public (<b>${dec(p.public)}</b>)</p><div class="partBarre"><i style="width:${pc}%"></i></div>
      <p class="sub">${publicTxt(x.k, p, !!media)}</p>
      <p>${a.proche ? `Le titre noté le plus proche est ${esc(a.proche.title)}${quoi(a.proche)}, qui lui ressemble à ${Math.round(a.connu * 100)} %.` : "Rien de ce que tu as noté ne lui ressemble : seul le public compte."}</p>
      ${seul ? `<p>Cette note repose surtout sur <b>${esc(seul.title)}</b> : à prendre avec prudence.</p>` : ""}
      ${cites.length || malus ? `<p>Tes goûts : ${dec(base)} (ta moyenne), puis</p><ul>${malus}${cites.map(v => li(v.apport, `${esc(v.title)}${quoi(v)} : <b>${fmt(v.note)}/10</b>, ressemble à ${Math.round(v.s * 100)} %${v.garde < 0.9 ? ` <span class="muted">(compte à ${Math.round(v.garde * 100)} % : public ${v.apport > 0 ? "nettement meilleur" : "nettement moins bon"})</span>` : ""} ${tags(v.i)}`)).join("")}${Math.abs(autres) >= 0.03 ? li(autres, "tes autres notes") : ""}</ul>` : ""}</div></details>`;
  }
  const G0 = () => G;
  const oublier = media => { if (media === "manga") GM = {}; delete GM[media]; delete xs[media]; delete garde[media]; };   // déconnexion
  return { etiquettes, apprendre, prevoir, predire, expliquer, oublier };
})();

// Les animés suivent exactement les mêmes écrans : une seule fabrique, deux réglages (M).
//   cle = documents Firestore ; act/id = attributs data- ; e = accord (vue / vu) ; garde = fiches du média ; poids = votes fictifs à 7 
const creerSeries = M => {
  const CACHE = M.cache, PAS = 24, E = M.e, A = "data-" + M.act, I = "data-" + M.id;
  const D = { liste: [], robot: null, etat: {}, cat: [], catMaj: 0, index: null, m: null, pret: false, enfants: new Set(), xs: [], parId: new Map(),
    ecran: "decouvrir", vue: "populaires", mes: "avoir", limite: PAS, filtres: { genres: [], sortie: "", longueur: "", complet: "" }, vues: false, ouvert: false };
  const LIB = { envie: "À voir", encours: "En cours", fini: "Vu" + E, non: "Pas pour moi" };
  const INDE = ["Hindi", "Tamil", "Telugu", "Malayalam", "Bengali", "Kannada", "Marathi", "Punjabi", "Panjabi", "Gujarati", "Urdu"];
  const GENRES = { Action: "Action", Adventure: "Aventure", Biography: "Biographie", Comedy: "Comédie", Crime: "Policier", Drama: "Drame", Family: "Famille", Fantasy: "Fantastique", History: "Histoire", Horror: "Horreur", Mystery: "Mystère", Romance: "Romance", "Sci-Fi": "Science-fiction", Thriller: "Thriller", War: "Guerre" };
  const LANGUES = { inde: "Langues indiennes", English: "Anglais", French: "Français", Spanish: "Espagnol", German: "Allemand", Italian: "Italien", Portuguese: "Portugais", Turkish: "Turc", Korean: "Coréen", Japanese: "Japonais", Chinese: "Chinois", Russian: "Russe", Polish: "Polonais", Danish: "Danois", Swedish: "Suédois", Norwegian: "Norvégien", Dutch: "Néerlandais", Arabic: "Arabe", Hebrew: "Hébreu", Thai: "Thaï", Ukrainian: "Ukrainien", Greek: "Grec", Persian: "Persan", Finnish: "Finnois", Czech: "Tchèque" };

  // ---------- modèle ----------
  const score = (n, v) => (v * n + M.poids * 7) / (v + M.poids);
  const court = s => s && (s.t ? s : { id: s.id, t: s.titre, a: s.annee, g: s.genres, n: s.note, v: s.votes, c: score(s.note, s.votes), m: s.mini });
  const net = e => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined));
  function fusion(liste, robot, etat, cat) {
    const parCle = new Map(((robot || {}).fiches || []).map(f => [f.cle, f])), fiches = new Map((cat || []).map(k => [k.id, k])), out = new Map();
    for (const t of liste) {
      const f = parCle.get(t.cle) || {}, lie = f.serie && f.confiance !== "doute", id = lie ? f.serie.id : "c:" + t.cle, e = etat[id] || {};
      const saisons = (f.dates || {}).saisons || 0, st = t.s === "envie" || t.s === "repere" ? null : t.s;   // « à voir » et repérages du sheet : une simple liste, pas une envie (Gaylor)
      if (!lie && !st && !e.s) continue;
      const vu = t.sa ? t.sa - 1 : /1st season/i.test(t.o || "") ? 1 : t.s === "fini" ? saisons || null : null;
      const k = lie ? fiches.get(id) || court(f.serie) : null;
      out.set(id, { id, cle: t.cle, titre: k ? k.t : t.t, k, dates: f.dates || null, s: st, n: t.n2 != null ? t.n2 : t.n, vu, attendue: t.sa, dateTexte: t.d,
        doute: lie ? null : f.serie ? [f.serie, ...(f.autres || [])].map(court) : [], ...net(e) });
    }
    for (const k of fiches.values()) if (!out.has(k.id)) out.set(k.id, { id: k.id, titre: k.t, k, dates: ((robot || {}).dates || {})[k.id] || null, s: null, ...net(etat[k.id] || {}) });
    for (const [id, e] of Object.entries(etat)) if (!out.has(id) && e.titre && e.s) out.set(id, { id, k: court(e.fiche) || null, dates: ((robot || {}).dates || {})[id] || null, ...e });
    // Titre ajouté depuis la recherche : fiche sans genres, il est déjà dans le bon onglet (28/12/2026 : « Secret Level », noté mais invisible dans Animés)
    return [...out.values()].filter(x => !x.k || !x.k.g || M.garde(x.k)).map(noterEtapes);
  }
  // ---------- étapes (animés) : saisons et films d'une même œuvre, d'après MyAnimeList ----------
  const sortie = (e, j) => !!e[5] && e[5] <= j && (e[6] != null || e[5].length === 10);
  // Rang de la dernière étape vue (-1 = aucune). Sans choix fait dans l'appli : la dernière partie de la dernière saison vue
  function rangVu(x, j = jour()) {
    const se = (x.k || {}).se || [], v = se.findIndex(e => e[0] === x.vm);
    if (x.vm === 0) return -1;
    if (v >= 0) return v;
    if (x.s !== "fini" && x.s !== "encours") return -1;
    const tv = se.map((e, i) => [e, i]).filter(([e]) => !e[10] && sortie(e, j) && (e[2] === "s" || x.k.fi)), tout = x.s === "fini" && (x.vu == null || x.k.fi || !(x.attendue && x.vu === x.attendue - 1) && x.vu >= ((x.dates || {}).saisons || Infinity));
    const l = tv.filter(([e]) => tout || (e[3] || 1) <= (x.vu || 0));
    return l.length ? l[l.length - 1][1] : -1;
  }
  const restantes = x => { const n = rangVu(x); return ((x.k || {}).se || []).filter((e, i) => i > n && !e[10]); };
  // Demande de Gaylor : le score est celui de ce qu'il reste à voir, chaque étape comptant moitié moins que la précédente
  const moyenneEtapes = l => { const n = l.filter(e => e[6]); return n.length ? { mn: n.reduce((s, e, i) => s + e[6] / 2 ** i, 0) / n.reduce((s, e, i) => s + 1 / 2 ** i, 0), mv: n[0][7] } : null; };
  const scoreMal = m => (m.mv * m.mn + 20000 * 7) / (m.mv + 20000);
  // Séries (et animation occidentale) : saisons d'après les notes IMDb des épisodes, `sn` = [saison, épisodes, moyenne, votes].
  // Les épisodes sont notés plus haut que les séries : on ne garde que l'écart de chaque saison à la moyenne de la série, réduit s'il y a peu de votes.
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
  function noterEtapes(x) {
    if (!x.k || !x.k.se) return x.k && x.k.sn ? noterSaisons(x) : x;
    const toutes = x.k.se.filter(e => !e[10]), t = moyenneEtapes(toutes), a = moyenneEtapes(restantes(x)) || t;
    return t ? { ...x, k: { ...x.k, mn: a.mn, mv: a.mv, c: scoreMal(a), ct: scoreMal(t) } } : x;   // ct : l'œuvre entière, pour apprendre de ses notes
  }
  const nomEtape = e => e[10] ? "Film à part" : e[2] === "f" ? "Film" : `Saison ${e[3]}${e[4] ? `, partie ${e[4]}` : ""}`;

  // Dernière saison commencée. Une série tout juste marquée vue n'a pas encore ses dates du robot : on les déduit de sa fiche (IMDb compte aussi les saisons annoncées)
  const saisonsSorties = x => { const k = x.k || {}, l = k.sn || []; return Math.max((x.dates || {}).saisons || 0, (k.fs || [0])[0], l.length ? l[l.length - 1][0] : 0) || k.sa || 0; };

  // Suite d'une série vue ou en cours : 'sortie', 'datee', 'annoncee' ou null
  function suite(x) {
    if (x.s !== "fini" && x.s !== "encours") return null;
    if (x.k && x.k.se) {
      const l = restantes(x), e = l[0], j = jour(); if (!e) return null;
      if (sortie(e, j)) return { type: "sortie", etape: e, reste: l.filter(o => sortie(o, j)).length };
      return e[5] && e[5].length === 10 ? { type: "datee", etape: e, date: e[5] } : { type: "annoncee", etape: e, texte: e[5] ? (e[5].length === 7 ? new Date(e[5] + "-15").toLocaleDateString("fr-FR", { month: "long", year: "numeric" }) : e[5]) : "" };
    }
    const d = x.dates || {}, vu = x.vu || 0, ep = d.episode;
    if ((vu || x.s === "encours") && saisonsSorties(x) > vu) return { type: "sortie", saison: vu + 1, derniere: saisonsSorties(x), diffusion: ep && ep.saison === vu + 1 && ep.numero > 1 ? ep.date : null };
    if (d.suite && d.suite.saison > vu) return { type: d.suite.date ? "datee" : "annoncee", saison: d.suite.saison, date: d.suite.date };
    if (x.attendue && x.attendue > vu) return { type: "annoncee", saison: x.attendue, texte: x.dateTexte };
    return null;
  }
  const aRattraper = x => x.s === "fini" && (suite(x) || {}).type === "sortie";   // vue, mais une suite est sortie
  const predire = () => { D.gouts = Gouts.predire(M.cle, D.xs); }, expliquer = Gouts.expliquer;
  const pour = x => (x.pv ? x.pv.prevu : x.k && x.k.c ? x.k.c : 0);
  const docs = () => (S.etat && S.etat.reglages["docs" + M.r]) || "tous";
  const passeDocs = k => { const d = (k.g || []).includes("Documentary"); return docs() === "tous" || (docs() === "seuls" ? d : !d); };
  // Dessins animés pour enfants (demande de Gaylor) : les cacher sans perdre Avatar ou Rick et Morty. Jamais un titre japonais.
  // Étiquetés « enfants » par Wikipédia ou « Family » par IMDb, sauf s'ils sont aussi étiquetés adultes, ou si un large public adulte les note très bien
  function pourEnfants(ks) {
    const out = new Set(), garde = new Set(), debut = k => plat(k.t.split(":")[0]);
    for (const k of ks) {
      const t = (k.th || []).join("|"), fam = (k.g || []).includes("Family"), petits = /preschool/.test(t);
      if (k.l === "Japanese" || k.se || /adult|mature/.test(t) || (k.g || []).includes("Documentary") || !(fam || /child|kids|preschool/.test(t))) { if (/adult|mature/.test(t)) garde.add(debut(k)); continue; }
      const v = k.v || 0, n = k.n || 0;
      if (!petits && !fam && (n >= 8 && v >= 20000 || n >= 8.5 && v >= 10000 || /teen/.test(t) && n >= 8 && v >= 5000)) garde.add(debut(k)); else out.add(k);
    }
    const ids = new Set();   // « Star Wars: The Bad Batch » suit « Star Wars: The Clone Wars »
    for (const k of out) if (!(k.t.includes(":") && garde.has(debut(k)) && !/preschool/.test((k.th || []).join("|")))) ids.add(k.id);
    return ids;
  }
  const enfants = () => (S.etat && S.etat.reglages.enfants) || "masquer";
  const estEnfant = k => { const c = ((S.etat && S.etat.reglages.enfantsMain) || {})[k.id]; return c != null ? !!c : D.enfants.has(k.id); };   // classement à la main d'abord
  const passeEnfants = k => !M.origine || enfants() === "tous" || (enfants() === "seuls") === estEnfant(k);
  const ORIGINES = { "": "Tous", jp: "Japon", as: "Chine et Corée", occ: "Occident" };
  const origine = () => (M.origine && S.etat && S.etat.reglages.origineA) || "";
  const origineDe = k => k.l === "Japanese" || k.p === "JP" ? "jp" : ["Chinese", "Korean"].includes(k.l) || ["CN", "KR", "TW"].includes(k.p) ? "as" : "occ";
  const masquees = () => (S.etat && S.etat.reglages.langues) || ["inde"];
  const estIndienne = k => k.p === "IN" || INDE.includes(k.l);
  const masquee = k => { const l = masquees(); return (l.includes("inde") && estIndienne(k)) || l.includes(k.l); };
  function passe(k, f) {
    if (f.genres.length && !f.genres.some(g => (k.g || []).includes(g))) return false;
    if (f.sortie && !(f.sortie === "an" ? (k.d || "") >= new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10) && k.d <= jour() : f.sortie === "2020" ? k.a >= 2020 : f.sortie === "2010" ? k.a >= 2010 && k.a < 2020 : k.a < 2010)) return false;
    if (f.longueur && !(f.longueur === "film" ? k.fi : f.longueur === "serie" ? !k.fi : f.longueur === "mini" ? k.m : f.longueur === "1" ? !k.m && (k.sa || 1) <= 3 : (k.sa || 1) >= 4)) return false;
    return true;
  }
  const TRI = { populaires: x => x.k.w || 0, meilleures: pour, nouvelles: pour };
  const PERIODES = [[7, "1 semaine"], [31, "1 mois"], [92, "3 mois"], [365, "1 an"], [0, "Toutes"]];
  const periode = () => { const p = S.etat && S.etat.reglages["periode" + M.r]; return p == null ? 31 : p; };
  const triPop = () => (S.etat && S.etat.reglages["triPop" + M.r]) || "vues";
  // jours : pour « populaires », ne garder que les séries ayant sorti un épisode dans cette période (0 = toutes)
  function selection(xs, vue, aujourdhui, jours = 0) {
    const min = jours && xs.some(x => x.k && x.k.de) ? new Date(new Date(aujourdhui) - jours * 864e5).toISOString().slice(0, 10) : "";
    const an = new Date(new Date(aujourdhui) - 365 * 864e5).toISOString().slice(0, 10);
    const ok = { populaires: k => k.w > 0 && (k.de || "") >= min, meilleures: k => k.c >= 7.5, nouvelles: k => (k.d || "") >= an && k.d <= aujourdhui && (k.n >= 7 && k.v >= 500 || k.mn >= 7 && k.mv >= 3000) }[vue];
    return xs.filter(x => x.k && ok(x.k)).sort((a, b) => TRI[vue](b) - TRI[vue](a));
  }

  // ---------- affichage ----------
  const LOUPE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>';
  const jour = () => new Date().toISOString().slice(0, 10);
  const dateFr = d => new Date(d + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  const dec = (n, k = 1) => Number(n).toFixed(k).replace(".", ","), ent = n => new Intl.NumberFormat("fr-FR").format(Math.round(n));
  const affiche = x => { const i = (x.k || {}).img || (x.dates || {}).image; return `<div class="affiche">${i ? `<img loading="lazy" src="${esc(i)}" alt="" onerror="this.remove()">` : ""}<span>${esc(x.titre)}</span></div>`; };
  const saisonsTxt = k => k.fi && (k.se || []).filter(e => !e[10]).length < 2 ? `film${k.du ? ` · ${Math.floor(k.du / 60)} h ${String(k.du % 60).padStart(2, "0")}` : ""}` : k.fi ? `${k.se.filter(e => !e[10]).length} films` : k.se && k.se.length ? (n => (f => `${n} saison${n > 1 ? "s" : ""}${f ? ` · ${f} film${f > 1 ? "s" : ""}` : ""}`)(k.se.filter(e => e[2] === "f" && !e[10]).length))(Math.max(1, ...k.se.filter(e => e[5] && e[5] <= jour()).map(e => e[3] || 0))) : k.m ? "mini-série" : k.sa ? `${k.sa} saison${k.sa > 1 ? "s" : ""}` : "";
  const infos = k => [k.a, saisonsTxt(k), (k.g || []).filter(g => g !== "Animation").map(g => GENRES[g] || g).join(", ")].filter(Boolean).join(" · ");
  // Il attend que tous les épisodes soient sortis : fin de la saison en cours. null = rien à dire (inconnu, film)
  function finSaison(x, j = jour()) {
    const k = x.k || {}, f = (x.dates || {}).fs || k.fs, court = d => new Date(d + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "long", ...(Math.abs(new Date(d) - new Date(j)) > 250 * 864e5 ? { year: "numeric" } : {}) }).replace(/^1 /, "1er ");
    if (k.fi) return null;
    if (!f) return k.et === "Ended" ? { complet: true, txt: "✓ Série terminée, tout est sorti" } : null;
    const nom = k.se ? "Saison en cours" : `Saison ${f[0]}`, ou = f[1] > j && f[3] < f[4] ? ` · ${f[3]} épisode${f[3] > 1 ? "s" : ""} sur ${f[4]}` : "";
    if (f[2] === 2) return { complet: false, txt: `⏳ ${nom} : date de fin inconnue` };
    if (f[1] > j && f[2] === 3) return { complet: false, txt: `⏳ ${nom} : épisodes au moins jusqu'au ${court(f[1])}` };
    if (f[1] > j) return { complet: false, fin: f[1], txt: `⏳ ${nom} : dernier épisode ${f[2] ? "vers le" : "le"} ${court(f[1])}${f[2] ? " (estimation)" : ""}${ou}` };
    return { complet: true, txt: `✓ ${k.et === "Ended" ? "Série terminée, tout est sorti" : k.se ? "Tout est sorti" : `Saison ${f[0]} complète`} depuis le ${court(f[1])}` };
  }
  const finHtml = x => { const f = finSaison(x); return f ? `<div class="sub finS${f.complet ? " ok" : ""}">${f.txt}</div>` : ""; };
  const bt = (act, txt, plein, extra = "") => `<button class="btn small${plein ? "" : " ghost"}" ${A}="${act}" ${extra}>${txt}</button>`;
  const notesK = k => (k.n ? `<div class="sub">IMDb ${dec(k.n)} · ${ent(k.v)} votes${k.nr && Math.abs(k.nr - k.n) >= 0.05 ? ` · saisons à voir ${dec(k.nr)}` : ""}</div>` : !k.mn && k.d && !k.fi ? `<div class="sub">Trop récent${E} pour avoir une note</div>` : "") + (k.mn ? `<div class="sub">MyAnimeList ${dec(k.mn, 2)}${k.se && k.ct && Math.abs(k.ct - k.c) > 0.001 ? " pour ce qu'il te reste à voir" : ` · ${ent(k.mv)} votes`}</div>` : "");
  const blocScore = x => x.k && x.k.c ? `<div class="scoreS" title="${x.pv ? "Note prévue pour toi" : "Score public"}">${dec(pour(x), x.pv ? 1 : 2)}<small>${x.pv ? "/ 10 prévu" : "score"}</small></div>` : "";
  function boutons(x) {
    if (x.s === "encours" && x.k && x.k.se && restantes(x)[0]) { const e = restantes(x)[0]; return bt("etape", e[2] === "f" ? "Film vu" : `${nomEtape(e)} vue`, true, `data-v="${e[0]}"`) + bt("pause", "Remettre à voir"); }
    if (x.s === "encours") return bt("saison", `Saison ${(x.vu || 0) + 1} vue`, true) + bt("pause", "Remettre à voir");
    if (aRattraper(x)) { const q = suite(x); return (q.etape ? bt("etape", q.etape[2] === "f" ? "Film vu" : `${nomEtape(q.etape)} vue`, true, `data-v="${q.etape[0]}"`) : bt("saison", `Saison ${q.saison} vue`, true)) + bt("commence", "En cours"); }
    if (x.s === "fini") return bt("noter", x.n != null ? `★ ${fmt(x.n)}/10` : "☆ Noter");
    if (x.s === "non") return bt("retablir", "Rétablir");
    const avoir = x.s === "envie";
    return (D.ecran === "mes" && avoir ? bt("commence", "Je commence") : bt("envie", x.s === "envie" ? "✓ À voir" : "+ À voir", x.s === "envie")) + bt("vue", `Déjà vu${E}`);
  }
  const carte = (x, rang) => { const k = x.k || {}; return `<li class="card cs" ${I}="${esc(x.id)}">
      <button class="ouvrir" ${A}="fiche" aria-label="Fiche de ${esc(x.titre)}">${affiche(x)}</button>
      <div class="body"><div class="tete"><button class="titreS" ${A}="fiche">${rang ? `<span class="muted">${rang}.</span> ` : ""}${esc(x.titre)}${x.s === "envie" && D.ecran === "mes" ? ' <span class="coeur">♥</span>' : ""}${aRattraper(x) ? ' <span class="badge st">à rattraper</span>' : ""}</button>${blocScore(x)}</div>
        <div class="sub">${esc(infos(k))}</div>${notesK(k)}${finHtml(x)}
        <div class="actsS">${boutons(x)}<button class="btn small ghost plusS" ${A}="fiche" aria-label="Plus">⋯</button></div></div></li>`; };
  const cartes = (l, rang) => `<ol class="list grilleS">${l.slice(0, D.limite).map((x, i) => carte(x, rang ? i + 1 : 0)).join("")}</ol>` + (l.length > D.limite ? `<button class="btn ghost more" ${A}="plus">Afficher plus</button>` : "");
  const seg = (nom, choix, actif) => `<div class="seg" role="group">${choix.map(([v, t]) => `<button ${A}="${nom}" data-v="${v}" class="${v === actif ? "on" : ""}" aria-pressed="${v === actif}">${t}</button>`).join("")}</div>`;
  const puce = (act, v, t, on) => `<button class="chip${on ? " on" : ""}" ${A}="${act}" data-v="${esc(v)}">${esc(t)}</button>`;
  const vide = (t, b = "") => `<p class="empty">${t} ${b}</p>`;

  function panneau() {
    const f = D.filtres, nb = f.genres.length + !!f.sortie + !!f.longueur + !!f.complet + (docs() !== "tous") + (!!M.origine && enfants() !== "masquer"), l = masquees();
    const connues = [...new Set(D.xs.map(x => x.k && x.k.l).filter(y => y && !INDE.includes(y) && !l.includes(y)))].sort((a, b) => (LANGUES[a] || a).localeCompare(LANGUES[b] || b));
    return `<button class="btn small ghost ouvreF" ${A}="panneau">Filtres${nb ? ` · ${nb}` : ""}</button><div class="panneau${D.ouvert ? " on" : ""}">
      <h4>Genre</h4><div class="chips">${Object.entries(GENRES).map(([g, t]) => puce("genre", g, t, f.genres.includes(g))).join("")}</div>
      <h4>Épisodes</h4><div class="chips">${[["", "Tous"], ["oui", "Tout est sorti"], ["non", "En cours de diffusion"]].map(([v, t]) => puce("complet", v, t, (f.complet || "") === v)).join("")}</div>
      <h4>Sortie</h4><div class="chips">${[["", "Toutes"], ["an", "Moins d'un an"], ["2020", "Depuis 2020"], ["2010", "2010-2019"], ["avant", "Avant 2010"]].map(([v, t]) => puce("sortie", v, t, f.sortie === v)).join("")}</div>
      <h4>Longueur</h4><div class="chips">${[["", "Toutes"], ...(M.origine ? [["serie", "Sans les films"], ["film", "Films"]] : []), ["mini", "Mini-série"], ["1", "1 à 3 saisons"], ["4", "4 et plus"]].map(([v, t]) => puce("longueur", v, t, f.longueur === v)).join("")}</div>
      ${M.origine ? `<h4>Dessins animés pour enfants</h4><div class="chips">${[["masquer", "Masqués"], ["tous", "Visibles"], ["seuls", "Seulement"]].map(([v, t]) => puce("enfants", v, t, enfants() === v)).join("")}</div>` : ""}
      <h4>Documentaires</h4><div class="chips">${[["tous", "Visibles"], ["masquer", "Masqués"], ["seuls", "Seulement"]].map(([v, t]) => puce("docs", v, t, docs() === v)).join("")}</div>
      ${nb ? `<button class="lien" ${A}="effacer">Effacer les filtres</button>` : ""}
      <h4>Langues masquées <span class="hint">gardées en mémoire</span></h4><div class="chips">${l.map(y => puce("demasquer", y, (LANGUES[y] || y) + " ✕", true)).join("")}
        <select id="masquerL" aria-label="Masquer une langue"><option value="">+ Masquer…</option>${l.includes("inde") ? "" : `<option value="inde">Langues indiennes</option>`}${connues.map(y => `<option value="${esc(y)}">${esc(LANGUES[y] || y)}</option>`).join("")}</select></div></div>`;
  }
  function decouvrir() {
    // Demande de Gaylor : ce qu'il a mis « à voir » et ce qu'il a à rattraper est toujours dans « Meilleures », même sous le seuil.
    // « Populaires » (25/12/2026) : uniquement ce qui correspond à la période et aux filtres choisis
    const vue = D.vue === "meilleures" && D.filtres.sortie === "an" ? "nouvelles" : D.vue;   // « Moins d'un an » : seuil plus souple, une nouveauté a peu de votes
    const strict = D.vue === "populaires", choisies = selection(D.xs, vue, jour(), periode()), dedans = new Set(choisies), siennes = new Set(D.xs.filter(x => x.k && (x.s === "envie" || aRattraper(x))));
    const tout = [...choisies, ...(strict ? [] : [...siennes].filter(x => !dedans.has(x)))].filter(x => (!strict && siennes.has(x) || !masquee(x.k) && passeDocs(x.k) && passeEnfants(x.k)) && x.s !== "non" && passe(x.k, D.filtres) && (!D.filtres.complet || (D.filtres.complet === "oui") === (finSaison(x) || { complet: true }).complet) && (!origine() || origineDe(x.k) === origine()))
      .sort((a, b) => TRI[D.vue](b) - TRI[D.vue](a) || pour(b) - pour(a));
    if (D.vue === "populaires" && triPop() === "score") tout.sort((a, b) => pour(b) - pour(a));
    const deja = tout.filter(x => (x.s === "fini" || x.s === "encours") && !siennes.has(x)), l = D.vues ? tout : tout.filter(x => !deja.includes(x));
    const officiel = `<a href="${M.officiel[0]}" target="_blank" rel="noopener">${M.officiel[1]}</a>`;
    const aide = { populaires: (D.robot.mode === "wikipedia" ? `Les plus consulté${E}s sur Wikipédia (en anglais) ces 7 derniers jours.` : /jour/.test(D.robot.mode) ? `Séries qui gagnent le plus de votes sur IMDb depuis ${D.robot.mode}.` : "Séries les plus suivies en ce moment selon TVmaze.") + ` Voir aussi le ${officiel}.`,
      meilleures: D.gouts ? `Les mieux noté${E}s d'IMDb, classé${E}s par note prévue d'après tes ${D.gouts.N} notes (séries, animés et films).` : `Les mieux noté${E}s d'IMDb, note tirée vers 7 quand il y a peu de votes.` }[D.vue];
    return `<div class="decouvrir"><aside>${panneau()}</aside><div>${seg("vueD", [["populaires", "Populaires"], ["meilleures", `Meilleur${E}s`]], D.vue)}
      ${M.origine ? `<div class="chips periode"><span class="sub">Origine :</span>${Object.entries(ORIGINES).map(([v, t]) => puce("origine", v, t, origine() === v)).join("")}</div>` : ""}
      ${D.vue === "populaires" ? `<div class="chips periode"><span class="sub">Dernier épisode sorti depuis :</span>${PERIODES.map(([v, t]) => puce("periode", String(v), t, periode() === v)).join("")}</div><div class="chips periode"><span class="sub">Trier par :</span>${[["vues", "Popularité"], ["score", "Score"]].map(([v, t]) => puce("triPop", v, t, triPop() === v)).join("")}</div>` : ""}
      <p class="meta">${aide}<br>${l.length} ${M.mots}${deja.length ? ` · ${D.vues ? `${deja.length} déjà vu${E}s affiché${E}s · <button class="lien" ${A}="dejaVues">les masquer</button>` : `${deja.length} déjà vu${E}s masqué${E}s · <button class="lien" ${A}="dejaVues">les afficher</button>`}` : ""}</p>
      ${l.length ? cartes(l, true) : vide(D.vue === "populaires" && periode() ? `Auc${M.un} avec ces filtres sur cette période.` : `Auc${M.un} avec ces filtres.`, `<button class="lien" ${A}="effacer">Effacer les filtres</button>`)}</div></div>`;
  }
  const ligne = (x, sous, droite, acts = "") => `<li class="ligneS" ${I}="${esc(x.id)}"><button class="ouvrir" ${A}="fiche" aria-label="Fiche de ${esc(x.titre)}">${affiche(x)}</button><div><button class="titreS" ${A}="fiche">${esc(x.titre)}</button><div class="sub">${sous}</div>${acts ? `<div class="actsS">${acts}</div>` : ""}</div><span class="meta">${droite}</span></li>`;
  const suites = () => D.xs.filter(x => x.s === "fini").map(x => ({ x, q: suite(x) })).filter(o => o.q);
  function suivi() {
    const cours = D.xs.filter(x => x.s === "encours"), t = suites(), sorties = t.filter(o => o.q.type === "sortie"), dates = t.filter(o => o.q.type === "datee").sort((a, b) => a.q.date.localeCompare(b.q.date)), sans = t.filter(o => o.q.type === "annoncee");
    const sec = (titre, hint, l) => l.length ? `<h2>${titre} <span class="hint">${hint}</span></h2><ul class="plain">${l.join("")}</ul>` : "";
    return (sec("En cours", "", cours.map(x => ligne(x, x.k && x.k.se && restantes(x)[0] ? `prochaine étape : ${nomEtape(restantes(x)[0]).toLowerCase()}` : `saison ${(x.vu || 0) + 1}${(x.dates || {}).saisons ? ` sur ${x.dates.saisons}` : ""}`, "", boutons(x)))) +
      sec("À rattraper", "une suite est sortie", sorties.map(({ x, q }) => q.etape ? ligne(x, `${nomEtape(q.etape)} : ${esc(q.etape[1])}${q.etape[6] ? ` · <b class="noto">${dec(q.etape[6], 2)}</b>` : ""}${q.reste > 1 ? ` · ${q.reste} étapes à voir` : ""}`, "", bt("etape", q.etape[2] === "f" ? "Film vu" : `${nomEtape(q.etape)} vue`, true, `data-v="${q.etape[0]}"`) + bt("fiche", "Voir la liste") + bt("stop", "J'arrête")) : ligne(x, `Saison ${q.saison} sortie${(o => o ? ` · <b class="noto">${dec(o.n, 1)}</b>` : "")(saisonsNotees(x.k || {}).find(o => o.s === q.saison))}${q.derniere > q.saison ? ` (jusqu'à la ${q.derniere})` : ""} · ${(f => f && !f.complet && ((x.dates || {}).fs || (x.k || {}).fs || [])[0] === q.saison ? f.txt.replace(/^⏳ Saison \d+ : /, "") : q.diffusion ? "encore en diffusion" : "complète")(finSaison(x))} · tu as vu la ${x.vu}`, "", bt("saison", `Saison ${q.saison} vue`, true) + bt("commence", "En cours") + bt("stop", "J'arrête")))) +
      sec("Bientôt", "", dates.map(({ x, q }) => ligne(x, q.etape ? `${nomEtape(q.etape)} : ${esc(q.etape[1])}` : `saison ${q.saison}`, dateFr(q.date)))) +
      sec("Annoncées", "sans date précise", sans.map(({ x, q }) => ligne(x, q.etape ? `${nomEtape(q.etape)} : ${esc(q.etape[1])}` : `saison ${q.saison}`, q.texte && q.texte !== "?" ? esc(q.texte) : "")))) || vide("Aucune suite en vue pour l'instant.");
  }
  function mes() {
    const n0 = pour, envie = x => x.s === "envie" || aRattraper(x), l = { avoir: D.xs.filter(x => envie(x)).sort((a, b) => envie(b) - envie(a) || n0(b) - n0(a)),
      vues: D.xs.filter(x => x.s === "fini").sort((a, b) => (b.n ?? -1) - (a.n ?? -1) || n0(b) - n0(a)), ecartees: D.xs.filter(x => x.s === "non") };
    const doutes = D.xs.filter(x => x.doute && x.s !== "non");
    return seg("vueM", [["avoir", `À voir ${l.avoir.length}`], ["vues", `Vu${E}s ${l.vues.length}`], ["ecartees", `Écarté${E}s ${l.ecartees.length}`]], D.mes) +
      (doutes.length ? `<details class="bloc"><summary>${doutes.length} titre(s) à vérifier</summary><ul class="plain">${doutes.map(x => `<li ${I}="${esc(x.id)}"><strong>${esc(x.titre)}</strong><span class="lacts">${x.doute.map(c => bt("choix", `${esc(c.t)} (${c.a || "?"}, ${dec(c.n)})`, false, `data-v="${esc(c.id)}"`)).join("")}${bt("lien", "Coller un lien IMDb")}${bt("non", "Retirer")}</span></li>`).join("")}</ul></details>` : "") +
      (l[D.mes].length ? cartes(l[D.mes]) : vide({ avoir: "Ta liste est vide.", vues: `Auc${M.un} vu${E}.`, ecartees: `Auc${M.un} écarté${E}.` }[D.mes], D.mes === "avoir" ? `<button class="lien" ${A}="ecran" data-v="decouvrir">Voir les populaires</button>` : ""));
  }
  function rendre() {
    const el = $(M.corps), accueil = $(M.accueil);
    if (!D.pret || !D.robot || !D.cat.length) {
      const co = D.m && D.m.NU.user;
      el.innerHTML = accueil.innerHTML = vide(!co && !D.pret ? `Tes ${M.mots} sont privé${E}s : <button class="lien" ${A}="connexion">connecte-toi</button> pour les voir.` : D.pret && D.robot ? `Le robot prépare le catalogue : ${M.mots}. Reviens dans une dizaine de minutes.` : `Chargement de tes ${M.mots}…`); return;
    }
    D.xs = fusion(D.liste, D.robot, D.etat, D.cat); predire(); if (M.origine) D.enfants = pourEnfants(D.xs.filter(x => x.k).map(x => x.k)); D.parId = new Map(D.xs.map(x => [x.id, x]));
    const nb = suites().filter(o => o.q.type === "sortie").length, past = nb ? ` <span class="pastille">${nb}</span>` : "";
    $(M.nb).innerHTML = past;
    const libres = v => selection(D.xs, v, jour(), periode()).filter(x => !x.s && !masquee(x.k) && passeDocs(x.k) && passeEnfants(x.k)).slice(0, 14);
    const rail = (t, v) => `<h2 class="gap">${t} <button class="lien" ${A}="allerD" data-v="${v}">Tout voir</button></h2><div class="rail">${libres(v).map(x => `<button class="vign" ${A}="fiche" ${I}="${esc(x.id)}">${affiche(x)}<span class="sub"><b class="noto">${dec(pour(x), x.pv ? 1 : 2)}</b> · ${x.k.a}</span></button>`).join("")}</div>`;
    accueil.innerHTML = `<button class="champ" ${A}="chercher">${LOUPE} Rechercher ${M.un}…</button>` + (nb ? `<button class="bloc alerte" ${A}="allerS">${nb} suite${nb > 1 ? "s" : ""} à rattraper <span>Voir ›</span></button>` : "") + (M.e ? rail("Séries populaires", "populaires") + rail("Nouvelles séries", "nouvelles") : rail("Animés populaires", "populaires"));
    el.innerHTML = `<nav class="sousnav">${[["decouvrir", "Découvrir"], ["suivi", "Suivi" + past], ["mes", "Mes " + M.mots], ["gouts", "Goûts"]].map(([v, t]) => `<button ${A}="ecran" data-v="${v}" class="${v === D.ecran ? "on" : ""}">${t}</button>`).join("")}</nav><button class="champ" ${A}="chercher">${LOUPE} Rechercher ${M.un}…</button>` +
      { decouvrir, suivi, mes, gouts: () => MesGouts.html("ecran") }[D.ecran]() +
      `<p class="meta pied">Information courtesy of IMDb (<a href="https://www.imdb.com" target="_blank" rel="noopener">imdb.com</a>). Used with permission. Dates, images et résumés : <a href="https://www.tvmaze.com" target="_blank" rel="noopener">TVmaze</a> (CC BY-SA). Thèmes : Wikipédia (CC BY-SA) et Wikidata.${D.robot.mal ? " Notes MyAnimeList : API officielle." : ""} Mis à jour le ${new Date(D.robot.maj).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}.</p>`;
  }

  // ---------- fiche ----------
  // Liste des saisons et films : image, lien, note, et jusqu'où il en est
  function etapesHtml(x) {
    const se = (x.k || {}).se || []; if (!se.length || se.length === 1 && x.k.fi) return se.length ? `<p class="sub"><a href="https://myanimelist.net/anime/${se[0][0]}" target="_blank" rel="noopener">Voir sur MyAnimeList</a></p>` : "";
    const n = rangVu(x), j = jour(), an = d => !d ? "" : d.slice(0, 4);
    return `<h4 class="etT">Saisons et films <span class="hint">notes MyAnimeList</span></h4><ol class="etapes">${se.map((e, i) => { const vu = i <= n && !e[10], pr = e === restantes(x)[0];
      return `<li class="${vu ? "vu" : pr ? "pro" : ""}">${e[8] ? `<img loading="lazy" referrerpolicy="no-referrer" src="https://cdn.myanimelist.net/images/anime/${esc(e[8])}" alt="" onerror="this.style.visibility='hidden'">` : `<i></i>`}
        <div><a href="https://myanimelist.net/anime/${e[0]}" target="_blank" rel="noopener">${esc(e[1])}</a><div class="sub">${[nomEtape(e), an(e[5]), e[2] === "s" && e[9] ? `${e[9]} ép.` : ""].filter(Boolean).join(" · ")}${vu ? " · ✓ vu" : pr && n >= 0 ? " · <b>la suite</b>" : ""}</div></div>
        <b class="${e[6] ? "noto" : "muted"}">${e[6] ? dec(e[6], 2) : sortie(e, j) ? "–" : "à venir"}</b>${!e[10] && sortie(e, j) ? bt("etape", i === n ? "✓ Vu jusqu'ici" : "Vu jusqu'ici", i === n, `data-v="${i === n ? "retour" : e[0]}"`) : "<span></span>"}</li>`; }).join("")}</ol>`;
  }
  // Même liste pour les séries : images et dates demandées à TVmaze à l'ouverture de la fiche
  function saisonsHtml(x) {
    const l = saisonsNotees(x.k || {}), d = x.dates || {}, fait = x.s === "fini" || x.s === "encours", vu = fait ? x.vu ?? (x.s === "fini" ? saisonsSorties(x) : 0) : 0; if (!l.length) return "";
    const suite1 = l.find(o => o.s > vu);
    return `<h4 class="etT">Saisons <span class="hint">d'après les notes IMDb des épisodes</span></h4><ol class="etapes" id="saisonsL">${l.map(o => `<li data-saison="${o.s}" class="${o.s <= vu ? "vu" : o === suite1 ? "pro" : ""}"><i></i>
        <div><a href="https://www.imdb.com/title/${esc(x.id)}/episodes/?season=${o.s}" target="_blank" rel="noopener">Saison ${o.s}</a><div class="sub"><span class="anS"></span>${o.e} ép.${o.s <= vu ? " · ✓ vue" : o === suite1 && vu ? " · <b>la suite</b>" : ""}</div></div>
        <b class="noto">${dec(o.n, 1)}</b>${bt("vuS", o.s === vu ? "✓ Vu jusqu'ici" : "Vu jusqu'ici", o.s === vu, `data-v="${o.s === vu ? o.s - 1 : o.s}"`)}</li>`).join("")}</ol>`;
  }
  function imagesSaisons(tvm, x) {
    fetch(`https://api.tvmaze.com/shows/${tvm}/seasons`).then(r => r.ok ? r.json() : []).then(l => {
      const j = jour(), der = l.filter(s => s.premiereDate && s.premiereDate <= j).pop();
      if (der && der.endDate && x.k && !x.k.fs && !(x.dates || {}).fs && x.k.et !== "Ended" && !x.k.fi) { x.k.fs = [der.number, der.endDate, 0, 0, 0]; const el = $("#finF"); if (el && $("#ficheDlg").open) el.innerHTML = finHtml(x); }   // hors des plus populaires : à la demande
      for (const s of l) {
      const li = $(`#saisonsL [data-saison="${+s.number}"]`); if (!li) continue;
      if (s.premiereDate) li.querySelector(".anS").textContent = s.premiereDate.slice(0, 4) + " · ";
      if (s.image && li.querySelector("i")) { const im = new Image(); im.alt = ""; im.referrerPolicy = "no-referrer"; im.src = s.image.medium; li.querySelector("i").replaceWith(im); }
    } }).catch(() => {});
  }
  function fiche(id) {
    const x = D.parId.get(id); if (!x) return;
    const k = x.k || {}, d = x.dates || {}, q = suite(x), n = Math.max(d.saisons || 0, k.sa || 0, x.vu || 0), dlg = $("#ficheDlg"), avant = D.ecran;
    const dl = k.se ? [] : [d.suite && `Saison ${d.suite.saison} : ${d.suite.date ? dateFr(d.suite.date) : "annoncée, sans date"}`, d.episode && d.episode.date && `Prochain épisode : ${dateFr(d.episode.date)} (saison ${d.episode.saison}, épisode ${d.episode.numero})`, { Ended: "Terminée", Running: "Toujours en production", "To Be Determined": "Suite incertaine" }[k.et || d.etat]].filter(Boolean);
    const autres = [x.s !== "envie" && x.s !== "fini" ? bt("envie", "+ À voir") : "", x.s === "envie" ? bt("retablir", "Retirer de ma liste") : "", x.s !== "encours" ? bt("commence", x.s === "fini" ? `Je ${M.le} reprends` : `Je l'ai commencé${E}`) : "", x.s !== "fini" ? bt("vue", `Déjà vu${E}`) : bt("noter", x.n != null ? `★ ${fmt(x.n)}/10` : "☆ Noter"), x.s !== "non" ? bt("non", "Pas pour moi") : bt("retablir", "Rétablir"),
      M.origine && k.id && k.l !== "Japanese" && !k.se ? bt("enfant", estEnfant(k) ? "Pas pour enfants" : "Pour enfants") : "",
      k.l && k.l !== "English" && !masquee(k) ? bt("masquerDe", `Masquer : ${estIndienne(k) ? "langues indiennes" : (LANGUES[k.l] || k.l).toLowerCase()}`, false, `data-v="${estIndienne(k) ? "inde" : esc(k.l)}"`) : ""].join("");
    $("#ficheCorps").innerHTML = `<div class="ficheS" ${I}="${esc(id)}"><div class="haut">${affiche(x)}<div><div class="tete"><h3>${esc(x.titre)}</h3>${blocScore(x)}</div>
        ${k.tf ? `<div class="sub">${esc(k.tf)}</div>` : ""}<div class="sub">${esc([infos(k), k.ep ? `${k.ep} épisodes` : "", k.ch, k.l && (LANGUES[k.l] || k.l)].filter(Boolean).join(" · "))}</div>${notesK(k)}<div id="finF">${finHtml(x)}</div>${x.s ? `<span class="badge st">${LIB[x.s]}</span>` : ""}</div></div>
      ${expliquer(x)}<p id="resumeS">${k.r ? `${k.rl === "fr" ? "" : `<span class="badge gray">EN</span> `}${esc(k.r)}` : ""}</p>${dl.length ? `<p class="sub">${dl.map(esc).join("<br>")}</p>` : ""}
      ${etapesHtml(x)}${saisonsHtml(x)}
      ${(x.s === "fini" || x.s === "encours") && !k.m && !k.se && !saisonsNotees(k).length && n > 0 ? `<label class="vuS">Dernière saison vue <select data-schg="vu">${Array.from({ length: n + 1 }, (_, i) => `<option value="${i}"${i === (x.vu || 0) ? " selected" : ""}>${i || "aucune"}</option>`).join("")}</select></label>` : ""}
      <div class="actsS">${autres}</div><p class="sub">${id.startsWith("tt") ? `<a href="https://www.imdb.com/title/${esc(id)}/" target="_blank" rel="noopener">Voir sur IMDb</a>` : ""}${k.u ? ` · <a href="${esc(k.u)}" target="_blank" rel="noopener">TVmaze</a>` : ""}</p></div>`;
    if (!dlg.open) dlg.showModal();
    const tvm = (String(k.u || "").match(/shows\/(\d+)/) || [])[1], ms = saisonsNotees(k).length > 0; const demander = ms || !finSaison(x); if (demander && tvm) imagesSaisons(tvm, x);
    if ((!k.r || demander && !tvm) && !k.fi && id.startsWith("tt")) fetch("https://api.tvmaze.com/lookup/shows?imdb=" + id).then(r => r.ok ? r.json() : null).then(s => {
      if (!s) return; if (demander && !tvm) imagesSaisons(s.id, x); if (k.r) return; const t = document.createElement("div"); t.innerHTML = new DOMParser().parseFromString(s.summary || "", "text/html").body.textContent.replace(/</g, "&lt;");
      Object.assign(k, { r: t.textContent.slice(0, 400), img: k.img || (s.image || {}).medium, u: k.u || s.url, l: k.l || s.language, d: k.d || s.premiered });
      if (dlg.open && $(`#ficheCorps [${I}]`).dataset[M.id] === id) { $("#resumeS").textContent = k.r; const a = $("#ficheCorps .affiche"); if (k.img && !a.querySelector("img")) a.outerHTML = affiche(x); }
    }).catch(() => {});
  }

  // ---------- recherche ----------
  const plat = t => String(t).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  function chercher(q) {
    const m = plat(q).split(" ").filter(Boolean), res = $("#rechRes"); if (!m.join("").length) return void (res.innerHTML = "");
    const ok = t => { const p = " " + plat(t); return m.every(w => p.includes(" " + w)); };
    const lien = q.match(/tt\d{6,}/), miennes = D.xs.filter(x => x.s && x.s !== "non" && ok(x.titre)).slice(0, 8), vus = new Set(miennes.map(x => x.id));
    const autres = (D.index || []).filter(i => !vus.has(i[0]) && (lien ? i[0] === lien[0] : ok(i[1]))).slice(0, 20);
    for (const i of autres) if (!D.parId.has(i[0])) { const x = { id: i[0], titre: i[1], k: { id: i[0], t: i[1], a: i[2], n: i[3], v: i[4], c: i[4] >= 100 ? score(i[3], i[4]) : null }, dates: null, s: null }; D.parId.set(i[0], x); }
    // Séries animées trouvées depuis Séries : elles s'ouvrent dans Animés, où leur statut et leur note seront rangés
    const an = !M.origine && typeof Animes !== "undefined" && Animes.D.pret ? Animes.D : null, idsA = an && new Set((an.index || []).map(i => i[0])), animee = id => !!an && (idsA.has(id) || an.parId.has(id));
    const li = x => { const y = animee(x.id) && (an.parId.get(x.id) || { ...x }); if (y) { an.parId.set(y.id, y); return `<li><button class="resu" data-nact="fiche" data-nid="${esc(y.id)}"><span>${esc(y.titre)} <span class="meta">${y.k && y.k.a || ""} · animé</span></span><span class="meta">${y.s ? LIB[y.s] : y.k && y.k.c ? dec(pour(y), y.pv ? 1 : 2) : ""}</span></button></li>`; }
      return `<li><button class="resu" ${A}="fiche" ${I}="${esc(x.id)}"><span>${esc(x.titre)} <span class="meta">${x.k && x.k.a || ""}</span></span><span class="meta">${x.s ? LIB[x.s] : x.k && x.k.c ? dec(pour(x), x.pv ? 1 : 2) : ""}</span></button></li>`; };
    res.innerHTML = (miennes.length ? `<h4>Mes ${M.mots}</h4><ul class="plain">${miennes.map(li).join("")}</ul>` : "") + (autres.length ? `<h4>${M.e ? "Toutes" : "Tous"} les ${M.mots}</h4><ul class="plain">${autres.map(i => li(D.parId.get(i[0]))).join("")}</ul>` : D.index ? (miennes.length ? "" : vide(`Auc${M.un} trouvé${E}. Tu peux aussi coller un lien IMDb.`)) : vide(attenteIndex(D, A)));
  }
  async function ouvrirRecherche() {
    if (!D.pret) return $("#cloudBtn").click();
    $("#rechDlg").dataset.m = M.media; $("#rechTxt").placeholder = "Titre ou lien IMDb…"; $("#rechRes").innerHTML = ""; if (!$("#rechDlg").open) $("#rechDlg").showModal(); $("#rechTxt").focus(); D.rate = false;
    const encore = () => { if ($("#rechDlg").open && $("#rechDlg").dataset.m === M.media) chercher($("#rechTxt").value); }; encore();
    if (!D.index) { try { const p = await lireIndex(D, M.cle + "_index"); D.index = p.donnees; } catch { D.rate = true; } encore(); }
    if (!M.origine && typeof Animes !== "undefined" && Animes.D.pret && !Animes.D.index) { try { Animes.D.index = (await lireIndex(Animes.D, "anime_index")).donnees; encore(); } catch (e) { console.warn("Index des animés", e); } }
  }

  // ---------- actions ----------
  function maj(x, chgt, msg) {
    const avant = D.etat[x.id], e = { ...(avant || {}), ...chgt, titre: x.titre, maj: Date.now() };
    if (x.k) { const { r, w, se, sn, th, fs, ...f } = x.k; e.fiche = f; }   // garde la fiche si la série quitte le catalogue
    ecrire(x.id, e); toast(msg, () => ecrire(x.id, avant || null));
  }
  function retenirVues() {   // première rencontre d'une série vue : ses saisons déjà sorties, pour repérer les suivantes
    const lot = {};
    for (const x of fusion(D.liste, D.robot, D.etat, [])) if (x.s === "fini" && x.k && x.vu && (D.etat[x.id] || {}).vu == null) lot[x.id] = { ...(D.etat[x.id] || {}), titre: x.titre, vu: x.vu };
    if (!Object.keys(lot).length) return;
    Object.assign(D.etat, lot); D.m.ecrireEtats(M.cle, lot).catch(e => console.warn("Saisons vues non enregistrées", e));
  }
  function ecrire(id, e) {
    if (e) D.etat[id] = e; else delete D.etat[id];
    rendre(); cacher();
    if (!D.m || !D.m.NU.user) { Attente.mettre(M.cle, { [id]: e }); return toast("Gardé sur cet appareil, envoyé dès la connexion"); }
    D.m.ecrireEtats(M.cle, { [id]: e }).catch(err => toast("Non enregistré : " + (err.message || err)));
  }
  async function lier(x, imdb) {
    const liste = D.liste.map(t => t.cle === x.cle ? { ...t, imdb } : t), c = (x.doute || []).find(c => c.id === imdb);
    try { await D.m.ecrireListe(M.cle, liste); } catch (e) { return toast("Non enregistré : " + (e.message || e)); }
    D.liste = liste;
    if (c) { const f = D.robot.fiches.find(f => f.cle === x.cle); if (f) { f.serie = c; f.confiance = "manuel"; } }
    rendre(); cacher(); toast(c ? `${x.titre} relié à ${c.t} (${c.a})` : "Lien enregistré : la fiche sera complétée au prochain passage du robot");
  }
  function langues(l) { S.etat.reglages.langues = l; S.etat.reglages.maj = Date.now(); sauver(); for (const x of [Series, Animes, typeof Films !== "undefined" && Films]) if (x) x.rendre(); }
  function noter(x, chgt) {
    const autres = D.xs.filter(y => y.id !== x.id && y.s === "fini" && y.n != null).map(y => ({ id: y.id, title: y.titre, note: y.n })).sort((p, q) => q.note - p.note);
    demanderNote(x.id, false, { titre: x.titre, note: x.n, notes: autres, ok: n => maj(x, { ...chgt, s: "fini", n }, `${x.titre} : ${n}/10`) });
  }
  function aller(ecran) { D.ecran = ecran; D.limite = PAS; rendre(); choisirMedia(M.media); }
  const NAV = {
    connexion: () => $("#cloudBtn").click(), plus: () => { D.limite += PAS; rendre(); }, ecran: v => { D.ecran = v; D.limite = PAS; rendre(); scrollTo(0, 0); },
    vueD: v => { D.vue = v; D.limite = PAS; rendre(); }, vueM: v => { D.mes = v; D.limite = PAS; rendre(); }, dejaVues: () => { D.vues = !D.vues; rendre(); }, panneau: () => { D.ouvert = !D.ouvert; rendre(); },
    genre: v => { const g = D.filtres.genres, i = g.indexOf(v); i < 0 ? g.push(v) : g.splice(i, 1); rendre(); }, sortie: v => { D.filtres.sortie = v; rendre(); }, complet: v => { D.filtres.complet = v; rendre(); }, longueur: v => { D.filtres.longueur = v; rendre(); },
    triPop: v => { S.etat.reglages["triPop" + M.r] = v; S.etat.reglages.maj = Date.now(); sauver(); rendre(); },
    periode: v => { S.etat.reglages["periode" + M.r] = +v; S.etat.reglages.maj = Date.now(); sauver(); rendre(); },
    origine: v => { S.etat.reglages.origineA = v; S.etat.reglages.maj = Date.now(); sauver(); rendre(); },
    enfants: v => { S.etat.reglages.enfants = v; S.etat.reglages.maj = Date.now(); sauver(); rendre(); },
    docs: v => { S.etat.reglages["docs" + M.r] = v; S.etat.reglages.maj = Date.now(); sauver(); rendre(); }, chercher: () => ouvrirRecherche(),
    effacer: () => { if (docs() !== "tous") NAV.docs("tous"); if (M.origine && enfants() !== "masquer") NAV.enfants("masquer"); D.filtres = { genres: [], sortie: "", longueur: "" }; rendre(); }, demasquer: v => langues(masquees().filter(l => l !== v)),
    masquerDe: v => { langues([...masquees(), v]); $("#ficheDlg").close(); toast(`${LANGUES[v] || v} : masqué partout`, () => langues(masquees().filter(l => l !== v))); },
    allerD: v => { D.vue = v === "nouvelles" ? "meilleures" : v; if (v === "nouvelles") D.filtres = { genres: [], sortie: "an", longueur: "" }; aller("decouvrir"); }, allerS: () => aller("suivi"),
  };
  function action(b) {
    const act = b.dataset[M.act], v = b.dataset.v;
    if (NAV[act]) return NAV[act](v);
    const porteur = b.closest(`[${I}]`), x = porteur && D.parId.get(porteur.dataset[M.id]); if (!x) return;
    if (act === "fiche") return fiche(x.id);
    const derniere = x.k && x.k.se && x.k.se.filter(e => !e[10] && sortie(e, jour())).pop(), fin = derniere ? { vm: derniere[0] } : {};
    const sorties = saisonsSorties(x) || 1, dlg = $("#ficheDlg"), ouverte = dlg.open; if (dlg.open) dlg.close();
    if ($("#rechDlg").open) $("#rechDlg").close();
    if (act === "envie") { const off = x.s === "envie"; return maj(x, { s: off ? null : "envie" }, `${x.titre} : ${off ? "retiré" + E : "à voir"}`); }
    if (act === "non") return maj(x, { s: "non" }, `${x.titre} : pas pour moi`);
    if (act === "retablir") return maj(x, { s: null }, `${x.titre} : retiré${E} de la liste`);
    if (act === "pause") return maj(x, { s: "envie" }, `${x.titre} : à voir`);
    if (act === "etape") {   // « vu jusqu'ici » : retient l'étape, et la saison pour TVmaze
      const se = x.k.se, i = v === "retour" ? rangVu(x) - 1 : se.findIndex(e => e[0] === +v), av = se.slice(0, i + 1).filter(e => !e[10]), e = av[av.length - 1];
      const chgt = { vm: e ? e[0] : 0, vu: Math.max(0, ...av.map(o => o[3] || 0)) }, reste = se.some((o, k) => k > i && !o[10] && sortie(o, jour()));
      const s2 = x.s === "encours" && reste ? "encours" : e ? "fini" : x.s;
      if (!reste && x.n == null && e) return noter(x, chgt);
      maj(x, { ...chgt, s: s2 }, e ? `${x.titre} : vu jusqu'à « ${e[1]} »` : `${x.titre} : rien de vu`);
      if (ouverte) fiche(x.id);   // la fiche reste ouverte : on voit la liste et le score changer
      return;
    }
    if (act === "vuS") {   // une saison de série : « vu jusqu'ici »
      const vu = +v, l = saisonsNotees(x.k), reste = l.some(o => o.s > vu), chgt = { vu };
      if (vu && !reste && x.n == null) return noter(x, chgt);
      maj(x, { ...chgt, s: !vu ? x.s : x.s === "encours" && reste ? "encours" : "fini" }, `${x.titre} : ${vu ? `vu${E} jusqu'à la saison ${vu}` : "aucune saison vue"}`);
      if (ouverte) fiche(x.id);
      return;
    }
    if (act === "enfant") {
      const v = estEnfant(x.k) ? 0 : 1, m = { ...(S.etat.reglages.enfantsMain || {}), [x.id]: v };
      S.etat.reglages.enfantsMain = m; S.etat.reglages.maj = Date.now(); sauver(); rendre();
      return toast(`${x.titre} : ${v ? "classé pour enfants, masqué dans Découvrir" : "n'est plus classé pour enfants"}`);
    }
    if (act === "commence") return maj(x, { s: "encours", vu: x.s === "fini" ? x.vu || 0 : 0, ...(x.k && x.k.se ? { vm: x.s === "fini" && rangVu(x) >= 0 ? x.k.se[rangVu(x)][0] : 0 } : {}) }, `${x.titre} : en cours`);
    if (act === "stop") return maj(x, { s: "fini", vu: sorties, ...fin }, `${x.titre} : tu seras prévenu des prochaines saisons seulement`);
    if (act === "saison") { const vu = (x.vu || 0) + 1; return x.s === "encours" && vu >= sorties ? noter(x, { vu }) : maj(x, { vu }, `${x.titre} : saison ${vu} vue`); }
    if (act === "choix") return lier(x, v);
    if (act === "lien") { const m = (prompt(`Lien ou numéro IMDb (${M.mot}) :`) || "").match(/tt\d{6,}/); return m ? lier(x, m[0]) : undefined; }
    if (act === "vue") return noter(x, { vu: Math.max(x.vu || 0, sorties), ...fin });
    if (act === "noter") return noter(x, { vu: x.vu || sorties });
  }

  // ---------- données ----------
  function cacher() { return Coffre.ecrire(CACHE, { liste: D.liste, robot: D.robot, etat: D.etat, cat: D.cat, catMaj: D.catMaj }); }
  async function catalogue() {
    if (!D.robot || D.robot.mode === undefined || D.catMaj === D.robot.maj) return;
    try { const p = await D.m.lirePaquet(M.cle + "_catalogue"); if (p) { D.cat = p.donnees; D.catMaj = p.maj; cacher(); rendre(); if (D.recu) reprendreAnimees(); } } catch (e) { toast("Catalogue indisponible : " + (e.message || e)); }
  }
  function ouvrir(m) {   // appelé quand l'utilisateur est connecté
    if (D.suivi) return;
    D.m = m; const recu = new Set();
    D.suivi = m.suivreMedia(M.cle, (quoi, v) => {
      if (quoi === "erreur") return toast(`${M.mots} : ${v}`);
      if (quoi === "liste") D.liste = (v && v.titres) || [];
      if (quoi === "robot") { D.robot = v; catalogue(); }
      if (quoi === "etat") D.etat = (v && v.series) || {};
      recu.add(quoi);
      if (recu.size === 3) { D.pret = D.recu = true; if (D.robot) retenirVues(); cacher(); }
      rendre(); if (D.recu) reprendreAnimees();
    });
  }
  function fermer() { if (D.suivi) D.suivi(); Gouts.oublier(M.cle); Object.assign(D, { suivi: null, liste: [], robot: null, etat: {}, cat: [], catMaj: 0, index: null, pret: false, recu: false }); Coffre.effacer(CACHE); rendre(); }
  function init() {
    Coffre.lire(CACHE).then(c => { if (c && !D.suivi) { Object.assign(D, c, { pret: true }); rendre(); } });
    document.addEventListener("click", e => { const b = e.target.closest(`[${A}]`); if (b) action(b); });
    document.addEventListener("change", e => {
      if (e.target.id === "masquerL" && e.target.value) langues([...masquees(), e.target.value]);
      if (e.target.dataset.schg === "vu") { const x = D.parId.get(e.target.closest(`[${I}]`).dataset[M.id]); maj(x, { s: x.s, vu: +e.target.value }, `${x.titre} : dernière saison vue ${e.target.value}`); }
    });
    $("#rechTxt").addEventListener("input", e => { if ($("#rechDlg").dataset.m === M.media) chercher(e.target.value); });
    rendre();
  }
  return { M, init, ouvrir, fermer, pourEnfants, aRattraper, finSaison, fusion, suite, rangVu, restantes, selection, passe, score, Gouts, D, rendre, ouvrirRecherche, outils: { Coffre, lireIndex, attenteIndex, Gouts, LOUPE, dec, ent, dateFr, jour, plat, GENRES, LANGUES, INDE, masquees, masquee, langues } };
};
const Series = creerSeries({ cle: "serie", media: "series", cache: "pioche.serie2", act: "sact", id: "sid", corps: "#seriesCorps", accueil: "#accueilSeries", nb: "#nbSuites", r: "",
  un: "une série", mot: "série", mots: "séries", e: "e", le: "la", poids: 5000, garde: k => !(k.g || []).includes("Animation"), officiel: ["https://www.imdb.com/chart/tvmeter/", "classement officiel d'IMDb"] });
// Animés : tout le dessin animé en série, japonais ou non (choix de Gaylor). Note prévue activée à sa demande (24/12/2026), pas encore mesurée : 3 animés notés seulement.
const Animes = creerSeries({ cle: "anime", media: "animes", cache: "pioche.anime1", act: "nact", id: "nid", corps: "#animesCorps", accueil: "#accueilAnimes", nb: "#nbAnimes", r: "A",
  un: "un animé", mot: "animé", mots: "animés", e: "", le: "le", poids: 2000, garde: k => (k.g || []).includes("Animation"), origine: true, officiel: ["https://myanimelist.net/topanime.php?type=airing", "classement de MyAnimeList"] });
// Une série animée notée depuis Séries (avant le 28/12/2026) y était enregistrée mais jamais montrée, et Animés n'en savait rien (« Secret Level »).
// On la copie dans Animés si rien n'y a été dit d'elle ; rien n'est effacé, et une action faite dans Animés gagne toujours.
function aReprendre(etatS, visiblesS, etatA, parIdA) {
  return Object.fromEntries(Object.entries(etatS).filter(([id, e]) => e && e.s && !visiblesS.has(id) && parIdA.has(id) && !parIdA.get(id).s && !(etatA[id] || {}).maj));
}
function reprendreAnimees() {
  const s = Series.D, a = Animes.D; if (!s.recu || !a.recu || !s.parId || !a.parId || !a.m || !a.m.NU.user) return;
  const lot = aReprendre(s.etat, new Set(s.parId.keys()), a.etat, a.parId); if (!Object.keys(lot).length) return;
  Object.assign(a.etat, lot); Animes.rendre(); a.m.ecrireEtats("anime", lot).catch(e => console.warn("Animés notés dans Séries", e));
}
if (typeof module !== "undefined") { module.exports = Series; module.exports.aReprendre = aReprendre; module.exports.Animes = Animes; }
