/* Dig — films : Découvrir / Suivi / Mes films. Même principe que series.js, dont il reprend les outils. Données privées (Firestore) :
   dig/film_liste = import du sheet ; dig/film, film_catalogue, film_index = robot (IMDb, Wikidata, Wikipédia) ; dig/film_etat = actions.
   Fiche courte k : {id,t titre,tf titre français,a année,g genres,n note,v votes,c score,du durée,img,l langue,p pays,d sortie,df sortie française,
   r résumé,rl langue du résumé,w vues par jour,su suite (id),th thèmes}.
   Note prévue : `Gouts` (series.js), profil commun aux séries, animés et films ; mesuré sur 52 films notés, 0,17 (public seul) -> 0,31. */
const Films = (() => {
  const CACHE = "pioche.film1", PAS = 24;
  const O = (typeof Series !== "undefined" ? Series : require("./series.js")).outils, { Coffre, lireIndex, attenteIndex, Gouts, LOUPE, dec, ent, dateFr, jour, plat, LANGUES, INDE } = O;
  const GENRES = { ...O.GENRES, Animation: "Animation", Documentary: "Documentaire", Music: "Musique", Musical: "Comédie musicale", Western: "Western", Sport: "Sport" };
  const D = { liste: [], robot: null, etat: {}, cat: [], catMaj: 0, index: null, m: null, pret: false, xs: [], parId: new Map(),
    ecran: "decouvrir", vue: "populaires", mes: "avoir", limite: PAS, filtres: { genres: [], sortie: "", duree: "" }, vus: false, ouvert: false };
  const LIB = { envie: "À voir", fini: "Vu", non: "Pas pour moi" };
  const PERIODES = [[92, "3 mois"], [365, "1 an"], [1826, "5 ans"], [0, "Tous"]];

  // ---------- modèle ----------
  const score = (n, v) => (v * n + 175000) / (v + 25000);   // formule du Top 250 d'IMDb
  const court = s => s && (s.t ? s : { id: s.id, t: s.titre, a: s.annee, g: s.genres, n: s.note, v: s.votes, c: s.note ? score(s.note, s.votes) : null });
  function fusion(liste, robot, etat, cat) {
    const parCle = new Map(((robot || {}).fiches || []).map(f => [f.cle, f])), fiches = new Map((cat || []).map(k => [k.id, k])), out = new Map();
    const net = e => Object.fromEntries(Object.entries(e || {}).filter(([, v]) => v !== undefined));
    for (const t of liste) {
      const f = parCle.get(t.cle) || {}, lie = f.serie && f.confiance !== "doute", id = lie ? f.serie.id : "c:" + t.cle, k = lie ? fiches.get(id) || court(f.serie) : null;
      const st = t.s === "envie" || t.s === "repere" ? null : t.s;   // « à voir » et repérages du sheet : une simple liste, pas une envie (Gaylor)
      if (!lie && !st && !(etat[id] || {}).s) continue;
      out.set(id, { id, cle: t.cle, titre: k ? k.t : t.t, k, s: st, n: t.n, doute: lie ? null : f.serie ? [f.serie, ...(f.autres || [])].map(court) : [], ...net(etat[id]) });
    }
    for (const k of fiches.values()) if (!out.has(k.id)) out.set(k.id, { id: k.id, titre: k.t, k, s: null, ...net(etat[k.id]) });
    for (const [id, e] of Object.entries(etat)) if (!out.has(id) && e.titre && e.s) out.set(id, { id, k: court(e.fiche) || null, ...e });
    return [...out.values()];
  }
  const sorti = (k, j) => (k.d ? k.d <= j : !!k.n);
  // Suites pas encore vues des films vus : {x, de}, x = la suite
  function suites(xs) {
    const par = new Map(xs.map(x => [x.id, x])), out = new Map();
    for (const y of xs) {
      const x = y.s === "fini" && y.k && y.k.su && par.get(y.k.su);
      if (x && x.k && x.s !== "fini" && x.s !== "non") out.set(x.id, { x, de: y });
    }
    return [...out.values()];
  }
  function passe(k, f) {
    if (f.genres.length && !f.genres.some(g => (k.g || []).includes(g))) return false;
    if (f.sortie && !(f.sortie === "an" ? (k.d || "") >= new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10) : f.sortie === "2020" ? k.a >= 2020 : f.sortie === "2000" ? k.a >= 2000 && k.a < 2020 : k.a < 2000)) return false;
    return !f.duree || (!!k.du && (f.duree === "100" ? k.du <= 100 : f.duree === "140" ? k.du > 100 && k.du <= 140 : k.du > 140));
  }
  const pour = x => (x.pv ? x.pv.prevu : (x.k && x.k.c) || 0), chiffre = x => dec(pour(x), x.pv ? 1 : 2);
  // jours : pour « populaires », films sortis depuis moins de … jours (0 = tous)
  function selection(xs, vue, j, jours = 0) {
    const avant = n => new Date(new Date(j) - n * 864e5).toISOString().slice(0, 10), min = jours ? avant(jours) : "", an = avant(365);
    const date = k => k.d || (k.a ? k.a + "-01-01" : "");
    const ok = { populaires: k => k.w > 0 && sorti(k, j) && date(k) >= min, meilleurs: k => k.c >= 7.5, nouveaux: k => k.d && k.d >= an && k.d <= j && k.n >= 6.5 && k.v >= 1000, avenir: k => k.d > j }[vue];
    const tri = { populaires: (a, b) => (b.k.w || 0) - (a.k.w || 0), avenir: (a, b) => (b.k.w || 0) - (a.k.w || 0) }[vue] || ((a, b) => pour(b) - pour(a));
    return xs.filter(x => x.k && ok(x.k)).sort(tri);
  }

  // ---------- affichage ----------
  const reg = () => (typeof S !== "undefined" && S.etat ? S.etat.reglages : {});
  const regler = (c, v) => { S.etat.reglages[c] = v; S.etat.reglages.maj = Date.now(); sauver(); rendre(); };
  const periode = () => reg().periodeF ?? 365, triPop = () => reg().triPopF || "vues", docs = () => reg().docsF || "tous";
  const passeDocs = k => { const d = (k.g || []).includes("Documentary"); return docs() === "tous" || (docs() === "seuls" ? d : !d); };
  const visible = x => !O.masquee(x.k) && passeDocs(x.k) && x.s !== "non";
  const duree = m => m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? " " + String(m % 60).padStart(2, "0") : ""}` : `${m} min`;
  const affiche = x => `<div class="affiche">${x.k && x.k.img ? `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(x.k.img)}" alt="" onerror="this.remove()">` : ""}<span>${esc(x.titre)}</span></div>`;
  const infos = k => [k.a, k.du && duree(k.du), (k.g || []).map(g => GENRES[g] || g).join(", ")].filter(Boolean).join(" · ");
  const quand = k => k.d ? `${k.d > jour() ? "sort" : "sorti"} le ${dateFr(k.d)}${k.df ? " en France" : ""}` : "";
  const real = k => (k.th || []).filter(t => t[0] === "@").slice(0, 2).map(t => t.slice(1)).join(", ");
  const bt = (act, txt, plein, extra = "") => `<button class="btn small${plein ? "" : " ghost"}" data-fact="${act}" ${extra}>${txt}</button>`;
  const blocScore = x => pour(x) ? `<div class="scoreS" title="${x.pv ? "Note prévue pour toi" : "Score public"}">${chiffre(x)}<small>${x.pv ? "/ 10 prévu" : "score"}</small></div>` : "";
  function boutons(x) {
    if (x.s === "fini") return bt("noter", x.n != null ? `★ ${fmt(x.n)}/10` : "☆ Noter");
    if (x.s === "non") return bt("retablir", "Rétablir");
    return bt("envie", x.s === "envie" ? "✓ À voir" : "+ À voir", x.s === "envie") + (x.k && !sorti(x.k, jour()) ? "" : bt("vu", "Déjà vu"));
  }
  const carte = (x, rang) => { const k = x.k || {}, futur = k.d > jour(); return `<li class="card cs" data-fid="${esc(x.id)}">
      <button class="ouvrir" data-fact="fiche" aria-label="Fiche de ${esc(x.titre)}">${affiche(x)}</button>
      <div class="body"><div class="tete"><button class="titreS" data-fact="fiche">${rang ? `<span class="muted">${rang}.</span> ` : ""}${esc(x.titre)}${x.s === "envie" && D.ecran === "mes" ? ' <span class="coeur">♥</span>' : ""}</button>${blocScore(x)}</div>
        ${k.tf ? `<div class="sub">${esc(k.tf)}</div>` : ""}<div class="sub">${esc(infos(k))}</div>${k.n ? `<div class="sub">IMDb ${dec(k.n)} · ${ent(k.v)} votes</div>` : ""}
        ${futur ? `<div class="sub noto">${quand(k)}</div>` : D.ecran === "decouvrir" && D.vue === "meilleurs" && D.filtres.sortie === "an" ? `<div class="sub noto">${quand(k)}</div>` : ""}
        <div class="actsS">${boutons(x)}<button class="btn small ghost plusS" data-fact="fiche" aria-label="Plus">⋯</button></div></div></li>`; };
  const cartes = (l, rang) => `<ol class="list grilleS">${l.slice(0, D.limite).map((x, i) => carte(x, rang ? i + 1 : 0)).join("")}</ol>` + (l.length > D.limite ? `<button class="btn ghost more" data-fact="plus">Afficher plus</button>` : "");
  const seg = (nom, choix, actif) => `<div class="seg" role="group">${choix.map(([v, t]) => `<button data-fact="${nom}" data-v="${v}" class="${v === actif ? "on" : ""}" aria-pressed="${v === actif}">${t}</button>`).join("")}</div>`;
  const puce = (act, v, t, on) => `<button class="chip${on ? " on" : ""}" data-fact="${act}" data-v="${esc(v)}">${esc(t)}</button>`;
  const vide = (t, b = "") => `<p class="empty">${t} ${b}</p>`;

  function panneau() {
    const f = D.filtres, nb = f.genres.length + !!f.sortie + !!f.duree + (docs() !== "tous"), l = O.masquees();
    const connues = [...new Set(D.xs.map(x => x.k && x.k.l).filter(y => y && !INDE.includes(y) && !l.includes(y)))].sort((a, b) => (LANGUES[a] || a).localeCompare(LANGUES[b] || b));
    return `<button class="btn small ghost ouvreF" data-fact="panneau">Filtres${nb ? ` · ${nb}` : ""}</button><div class="panneau${D.ouvert ? " on" : ""}">
      <h4>Genre</h4><div class="chips">${Object.entries(GENRES).filter(([g]) => g !== "Documentary").map(([g, t]) => puce("genre", g, t, f.genres.includes(g))).join("")}</div>
      <h4>Sortie</h4><div class="chips">${[["", "Toutes"], ["an", "Moins d'un an"], ["2020", "Depuis 2020"], ["2000", "2000-2019"], ["avant", "Avant 2000"]].map(([v, t]) => puce("sortie", v, t, f.sortie === v)).join("")}</div>
      <h4>Durée</h4><div class="chips">${[["", "Toutes"], ["100", "Jusqu'à 1 h 40"], ["140", "1 h 40 à 2 h 20"], ["long", "Plus de 2 h 20"]].map(([v, t]) => puce("duree", v, t, f.duree === v)).join("")}</div>
      <h4>Documentaires</h4><div class="chips">${[["tous", "Visibles"], ["masquer", "Masqués"], ["seuls", "Seulement"]].map(([v, t]) => puce("docs", v, t, docs() === v)).join("")}</div>
      ${nb ? `<button class="lien" data-fact="effacer">Effacer les filtres</button>` : ""}
      <h4>Langues masquées <span class="hint">communes avec les séries</span></h4><div class="chips">${l.map(y => puce("demasquer", y, (LANGUES[y] || y) + " ✕", true)).join("")}
        <select id="masquerF" aria-label="Masquer une langue"><option value="">+ Masquer…</option>${l.includes("inde") ? "" : `<option value="inde">Langues indiennes</option>`}${connues.map(y => `<option value="${esc(y)}">${esc(LANGUES[y] || y)}</option>`).join("")}</select></div></div>`;
  }
  function decouvrir() {
    const recents = D.vue === "meilleurs" && D.filtres.sortie === "an";   // ancien onglet « Nouveaux » : seuil plus souple, une nouveauté a peu de votes
    const tout = selection(D.xs, recents ? "nouveaux" : D.vue, jour(), periode()).filter(x => visible(x) && passe(x.k, D.filtres)), pop = D.vue === "populaires";
    if (pop && triPop() === "score") tout.sort((a, b) => pour(b) - pour(a));
    const deja = tout.filter(x => x.s === "fini"), l = D.vus ? tout : tout.filter(x => x.s !== "fini");
    const aide = { populaires: `Films les plus consultés sur Wikipédia (en anglais) ces 7 derniers jours. Voir aussi le <a href="https://www.imdb.com/chart/moviemeter/" target="_blank" rel="noopener">classement officiel d'IMDb</a>.`,
      meilleurs: D.gouts ? `Les mieux notés d'IMDb, classés par note prévue d'après tes ${D.gouts.N} notes (films, séries et animés).` : "Tous les films sortis, par score : la note IMDb, tirée vers 7 quand il y a peu de votes.", avenir: "Films pas encore sortis, les plus attendus d'abord (vues sur Wikipédia)." }[D.vue];
    return `<div class="decouvrir"><aside>${panneau()}</aside><div>${seg("vueD", [["populaires", "Populaires"], ["meilleurs", "Meilleurs"], ["avenir", "À venir"]], D.vue)}
      ${pop ? `<div class="chips periode"><span class="sub">Sortis depuis :</span>${PERIODES.map(([v, t]) => puce("periode", String(v), t, periode() === v)).join("")}</div><div class="chips periode"><span class="sub">Trier par :</span>${[["vues", "Popularité"], ["score", "Score"]].map(([v, t]) => puce("triPop", v, t, triPop() === v)).join("")}</div>` : ""}
      <p class="meta">${aide}<br>${l.length} films${deja.length ? ` · ${deja.length} déjà vus ${D.vus ? "affichés" : "masqués"} · <button class="lien" data-fact="dejaVus">les ${D.vus ? "masquer" : "afficher"}</button>` : ""}</p>
      ${l.length ? cartes(l, D.vue !== "avenir") : vide("Aucun film avec ces filtres.", `<button class="lien" data-fact="effacer">Effacer les filtres</button>`)}</div></div>`;
  }
  const ligne = (x, sous, droite, acts = "") => `<li class="ligneS" data-fid="${esc(x.id)}"><button class="ouvrir" data-fact="fiche" aria-label="Fiche de ${esc(x.titre)}">${affiche(x)}</button><div><button class="titreS" data-fact="fiche">${esc(x.titre)}</button><div class="sub">${sous}</div>${acts ? `<div class="actsS">${acts}</div>` : ""}</div><span class="meta">${droite}</span></li>`;
  function suivi() {
    const j = jour(), q = suites(D.xs), de = new Map(q.map(o => [o.x.id, `suite de ${esc(o.de.titre)}`]));
    const attendus = [...new Set([...q.map(o => o.x), ...D.xs.filter(x => x.s === "envie" && x.k)])].filter(x => !sorti(x.k, j));
    const sec = (titre, hint, l) => l.length ? `<h2>${titre} <span class="hint">${hint}</span></h2><ul class="plain">${l.join("")}</ul>` : "";
    return (sec("Suites à voir", "tu as vu le film d'avant", q.filter(o => sorti(o.x.k, j)).map(o => ligne(o.x, [de.get(o.x.id), infos(o.x.k), o.x.k.n && `IMDb ${dec(o.x.k.n)}`].filter(Boolean).join(" · "), "", boutons(o.x) + bt("non", "Pas pour moi")))) +
      sec("Bientôt", "", attendus.filter(x => x.k.d).sort((a, b) => a.k.d.localeCompare(b.k.d)).map(x => ligne(x, de.get(x.id) || LIB[x.s] || "", dateFr(x.k.d) + (x.k.df ? "" : "<br>hors de France")))) +
      sec("Annoncés", "sans date précise", attendus.filter(x => !x.k.d).map(x => ligne(x, de.get(x.id) || LIB[x.s] || "", x.k.a || "")))) || vide("Aucune suite ni sortie attendue pour l'instant.");
  }
  function mes() {
    const l = { avoir: D.xs.filter(x => x.s === "envie").sort((a, b) => (b.s === "envie") - (a.s === "envie") || pour(b) - pour(a)),
      vus: D.xs.filter(x => x.s === "fini").sort((a, b) => (b.n ?? -1) - (a.n ?? -1) || pour(b) - pour(a)), ecartes: D.xs.filter(x => x.s === "non") }, doutes = D.xs.filter(x => x.doute && x.s !== "non");
    return seg("vueM", [["avoir", `À voir ${l.avoir.length}`], ["vus", `Vus ${l.vus.length}`], ["ecartes", `Écartés ${l.ecartes.length}`]], D.mes) +
      (doutes.length ? `<details class="bloc"><summary>${doutes.length} titre(s) à vérifier</summary><ul class="plain">${doutes.map(x => `<li data-fid="${esc(x.id)}"><strong>${esc(x.titre)}</strong><span class="lacts">${x.doute.map(c => bt("choix", `${esc(c.t)} (${c.a || "?"}${c.n ? ", " + dec(c.n) : ""})`, false, `data-v="${esc(c.id)}"`)).join("")}${bt("lien", "Coller un lien IMDb")}${bt("non", "Retirer")}</span></li>`).join("")}</ul></details>` : "") +
      (l[D.mes].length ? cartes(l[D.mes]) : vide({ avoir: "Ta liste est vide.", vus: "Aucun film vu.", ecartes: "Aucun film écarté." }[D.mes]));
  }
  function rendre() {
    const el = $("#filmsCorps"), accueil = $("#accueilFilms");
    if (!D.pret || !D.robot || !D.cat.length) {
      const co = D.m && D.m.NU.user; accueil.innerHTML = "";
      el.innerHTML = vide(!co && !D.pret ? `Tes films sont privés : <button class="lien" data-fact="connexion">connecte-toi</button> pour les voir.` : D.pret && !D.liste.length ? "Ta liste de films n'est pas encore dans ton compte." : D.pret ? "Le robot prépare le catalogue de films. Reviens dans une vingtaine de minutes." : "Chargement de tes films…"); return;
    }
    D.xs = fusion(D.liste, D.robot, D.etat, D.cat); D.gouts = Gouts.predire("film", D.xs); D.parId = new Map(D.xs.map(x => [x.id, x]));
    const nb = suites(D.xs).filter(o => sorti(o.x.k, jour())).length, past = nb ? ` <span class="pastille">${nb}</span>` : "";
    const rail = selection(D.xs, "populaires", jour(), 365).filter(x => !x.s && visible(x)).slice(0, 14);
    accueil.innerHTML = rail.length ? `<h2 class="gap">Films populaires <button class="lien" data-fact="allerD" data-v="populaires">Tout voir</button></h2><div class="rail">${rail.map(x => `<button class="vign" data-fact="fiche" data-fid="${esc(x.id)}">${affiche(x)}<span class="sub"><b class="noto">${pour(x) ? chiffre(x) : ""}</b> · ${x.k.a}</span></button>`).join("")}</div>` : "";
    el.innerHTML = `<nav class="sousnav">${[["decouvrir", "Découvrir"], ["suivi", "Suivi" + past], ["mes", "Mes films"], ["gouts", "Goûts"]].map(([v, t]) => `<button data-fact="ecran" data-v="${v}" class="${v === D.ecran ? "on" : ""}">${t}</button>`).join("")}</nav><button class="champ" data-fact="chercher">${LOUPE} Rechercher un film…</button>` +
      { decouvrir, suivi, mes, gouts: () => MesGouts.html("ecran") }[D.ecran]() +
      `<p class="meta pied">Information courtesy of IMDb (<a href="https://www.imdb.com" target="_blank" rel="noopener">imdb.com</a>). Used with permission. Dates, suites et thèmes : Wikidata. Affiches, résumés et vues : Wikipédia (textes CC BY-SA). Mis à jour le ${new Date(D.robot.maj).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}.</p>`;
  }

  // ---------- fiche ----------
  function fiche(id) {
    const x = D.parId.get(id); if (!x) return;
    const k = x.k || {}, dlg = $("#ficheDlg"), su = k.su && D.parId.get(k.su), av = D.xs.find(y => y.k && y.k.su === id);
    const lie = (t, y) => y ? `<br>${t} : <button class="lien" data-fact="fiche" data-fid="${esc(y.id)}">${esc(y.titre)}</button>${y.s ? ` (${LIB[y.s].toLowerCase()})` : ""}` : "";
    const futur = x.k && !sorti(k, jour()), autres = [x.s !== "envie" && x.s !== "fini" ? bt("envie", "+ À voir") : "", x.s === "envie" ? bt("retablir", "Retirer de ma liste") : "", x.s === "fini" ? bt("noter", x.n != null ? `★ ${fmt(x.n)}/10` : "☆ Noter") + bt("retablir", "Pas vu") : futur ? "" : bt("vu", "Déjà vu"), x.s !== "non" ? bt("non", "Pas pour moi") : bt("retablir", "Rétablir"),
      k.l && k.l !== "English" && k.l !== "French" && !O.masquee(k) ? bt("masquerDe", `Masquer : ${INDE.includes(k.l) || k.p === "IN" ? "langues indiennes" : (LANGUES[k.l] || k.l).toLowerCase()}`, false, `data-v="${INDE.includes(k.l) || k.p === "IN" ? "inde" : esc(k.l)}"`) : ""].join("");
    $("#ficheCorps").innerHTML = `<div class="ficheS" data-fid="${esc(id)}" data-sid=""><div class="haut">${affiche(x)}<div><div class="tete"><h3>${esc(x.titre)}</h3>${blocScore(x)}</div>
        ${k.tf ? `<div class="sub">${esc(k.tf)}</div>` : ""}<div class="sub">${esc([infos(k), k.l && (LANGUES[k.l] || k.l)].filter(Boolean).join(" · "))}</div>${real(k) ? `<div class="sub">De ${esc(real(k))}</div>` : ""}${k.n ? `<div class="sub">IMDb ${dec(k.n)} · ${ent(k.v)} votes</div>` : ""}${x.s ? `<span class="badge st">${LIB[x.s]}</span>` : ""}</div></div>
      ${Gouts.expliquer(x)}${k.r ? `<p>${k.rl === "en" ? `<span class="badge gray">EN</span> ` : ""}${esc(k.r)}</p>` : ""}<p class="sub">${esc(quand(k)).replace(/^./, c => c.toUpperCase())}${lie("Suite de", av)}${lie("Suite", su)}</p>
      <div class="actsS">${autres}</div><p class="sub">${id.startsWith("tt") ? `<a href="https://www.imdb.com/title/${esc(id)}/" target="_blank" rel="noopener">Voir sur IMDb</a>` : ""}</p></div>`;
    if (!dlg.open) dlg.showModal();
  }

  // ---------- recherche ----------
  function chercher(q) {
    const m = plat(q).split(" ").filter(Boolean), res = $("#rechRes"); if (!m.join("").length) return void (res.innerHTML = "");
    const ok = (...l) => l.some(t => { const p = " " + plat(t || ""); return m.every(w => p.includes(" " + w)); }), lien = (q.match(/tt\d{6,}/) || [])[0];
    const miens = D.xs.filter(x => x.s && x.s !== "non" && ok(x.titre, x.k && x.k.tf)).slice(0, 8), pris = new Set(miens.map(x => x.id));
    const autres = D.xs.filter(x => x.k && !pris.has(x.id) && (lien ? x.id === lien : ok(x.titre, x.k.tf))).sort((a, b) => (b.k.v || 0) - (a.k.v || 0)); autres.forEach(x => pris.add(x.id));
    for (const i of D.index || []) if (autres.length < 60 && !pris.has(i[0]) && (lien ? i[0] === lien : ok(i[1], i[5]))) {
      const x = D.parId.get(i[0]) || { id: i[0], titre: i[1], s: null, k: { id: i[0], t: i[1], tf: i[5], a: i[2], n: i[3], v: i[4], c: score(i[3], i[4]) } }; D.parId.set(i[0], x); autres.push(x); }
    const li = x => `<li><button class="resu" data-fact="fiche" data-fid="${esc(x.id)}"><span>${esc(x.titre)}${x.k && x.k.tf ? ` <span class="muted">(${esc(x.k.tf)})</span>` : ""} <span class="meta">${x.k && x.k.a || ""}</span></span><span class="meta">${x.s ? LIB[x.s] : pour(x) ? chiffre(x) : ""}</span></button></li>`;
    res.innerHTML = (miens.length ? `<h4>Mes films</h4><ul class="plain">${miens.map(li).join("")}</ul>` : "") + (autres.length ? `<h4>Tous les films</h4><ul class="plain">${autres.slice(0, 20).map(li).join("")}</ul>` : D.index ? (miens.length ? "" : vide("Aucun film trouvé. Tu peux aussi coller un lien IMDb.")) : vide(attenteIndex(D, "data-fact")));
  }
  async function ouvrirRecherche() {
    if (!D.pret) return $("#cloudBtn").click();
    const dlg = $("#rechDlg"); dlg.dataset.m = "films"; $("#rechTxt").placeholder = "Titre français, anglais ou lien IMDb…"; $("#rechRes").innerHTML = ""; if (!dlg.open) dlg.showModal(); $("#rechTxt").focus(); D.rate = false;
    const encore = () => { if (dlg.open && dlg.dataset.m === "films") chercher($("#rechTxt").value); }; encore();
    if (!D.index) { try { const p = await lireIndex(D, "film_index"); D.index = p.donnees; } catch { D.rate = true; } encore(); }
  }

  // ---------- actions ----------
  function maj(x, chgt, msg) {
    const avant = D.etat[x.id], e = { ...(avant || {}), ...chgt, titre: x.titre, maj: Date.now() };
    if (x.k) { const { r, rl, w, th, ...f } = x.k; e.fiche = f; }   // garde la fiche si le film quitte le catalogue
    ecrire(x.id, e); toast(msg, () => ecrire(x.id, avant || null));
  }
  function ecrire(id, e) {
    if (e) D.etat[id] = e; else delete D.etat[id];
    rendre(); cacher();
    if (!D.m || !D.m.NU.user) { Attente.mettre("film", { [id]: e }); return toast("Gardé sur cet appareil, envoyé dès la connexion"); }
    D.m.ecrireEtats("film", { [id]: e }).catch(err => toast("Non enregistré : " + (err.message || err)));
  }
  async function lier(x, imdb) {
    const liste = D.liste.map(t => t.cle === x.cle ? { ...t, imdb } : t), c = (x.doute || []).find(c => c.id === imdb);
    try { await D.m.ecrireListe("film", liste); } catch (e) { return toast("Non enregistré : " + (e.message || e)); }
    D.liste = liste;
    if (c) { const f = D.robot.fiches.find(f => f.cle === x.cle); if (f) { f.serie = c; f.confiance = "manuel"; } }
    rendre(); cacher(); toast(c ? `${x.titre} relié à ${c.t} (${c.a})` : "Lien enregistré : la fiche sera complétée au prochain passage du robot");
  }
  function noter(x) {
    const autres = D.xs.filter(y => y.id !== x.id && y.s === "fini" && y.n != null).map(y => ({ id: y.id, title: y.titre, note: y.n })).sort((p, q) => q.note - p.note);
    demanderNote(x.id, false, { titre: x.titre, note: x.n, notes: autres, ok: n => maj(x, { s: "fini", n }, `${x.titre} : ${n}/10`) });
  }
  const vers = (c, v) => { D[c] = v; D.limite = PAS; rendre(); };
  const NAV = {
    connexion: () => $("#cloudBtn").click(), plus: () => { D.limite += PAS; rendre(); }, ecran: v => { vers("ecran", v); scrollTo(0, 0); }, vueD: v => vers("vue", v), vueM: v => vers("mes", v),
    dejaVus: () => { D.vus = !D.vus; rendre(); }, panneau: () => { D.ouvert = !D.ouvert; rendre(); }, chercher: () => ouvrirRecherche(),
    genre: v => { const g = D.filtres.genres, i = g.indexOf(v); i < 0 ? g.push(v) : g.splice(i, 1); rendre(); }, sortie: v => { D.filtres.sortie = v; rendre(); }, duree: v => { D.filtres.duree = v; rendre(); },
    periode: v => regler("periodeF", +v), triPop: v => regler("triPopF", v), docs: v => regler("docsF", v),
    effacer: () => { D.filtres = { genres: [], sortie: "", duree: "" }; docs() !== "tous" ? regler("docsF", "tous") : rendre(); },
    demasquer: v => O.langues(O.masquees().filter(l => l !== v)), masquerDe: v => { O.langues([...O.masquees(), v]); $("#ficheDlg").close(); toast(`${LANGUES[v] || v} : masqué partout`, () => O.langues(O.masquees().filter(l => l !== v))); },
    allerD: v => { D.vue = v; vers("ecran", "decouvrir"); choisirMedia("films"); },
  };
  function action(b) {
    const act = b.dataset.fact, v = b.dataset.v;
    if (NAV[act]) return NAV[act](v);
    const porteur = b.closest("[data-fid]"), x = porteur && D.parId.get(porteur.dataset.fid); if (!x) return;
    if (act === "fiche") return fiche(x.id);
    for (const d of ["#ficheDlg", "#rechDlg"]) if ($(d).open) $(d).close();
    if (act === "envie") { const off = x.s === "envie"; return maj(x, { s: off ? null : "envie" }, `${x.titre} : ${off ? "retiré" : "à voir"}`); }
    if (act === "non") return maj(x, { s: "non" }, `${x.titre} : pas pour moi`);
    if (act === "retablir") return maj(x, { s: null }, `${x.titre} : retiré de la liste`);
    if (act === "vu" || act === "noter") return noter(x);
    if (act === "choix") return lier(x, v);
    if (act === "lien") { const m = (prompt("Lien ou numéro IMDb du film :") || "").match(/tt\d{6,}/); return m ? lier(x, m[0]) : undefined; }
  }

  // ---------- données ----------
  function cacher() { return Coffre.ecrire(CACHE, { liste: D.liste, robot: D.robot, etat: D.etat, cat: D.cat, catMaj: D.catMaj }); }
  async function catalogue() {
    if (!D.robot || D.catMaj === D.robot.maj) return;
    try { const p = await D.m.lirePaquet("film_catalogue"); if (p) { D.cat = p.donnees; D.catMaj = p.maj; cacher(); rendre(); } } catch (e) { toast("Catalogue de films indisponible : " + (e.message || e)); }
  }
  function ouvrir(m) {   // appelé quand l'utilisateur est connecté
    if (D.suivi) return;
    D.m = m; const recu = new Set();
    D.suivi = m.suivreMedia("film", (quoi, v) => {
      if (quoi === "erreur") return toast("Films : " + v);
      if (quoi === "liste") D.liste = (v && v.titres) || [];
      if (quoi === "robot") { D.robot = v; catalogue(); }
      if (quoi === "etat") D.etat = (v && v.series) || {};
      recu.add(quoi);
      if (recu.size === 3) { D.pret = true; cacher(); }
      rendre();
    });
  }
  function fermer() { if (D.suivi) D.suivi(); Gouts.oublier("film"); Object.assign(D, { suivi: null, liste: [], robot: null, etat: {}, cat: [], catMaj: 0, index: null, pret: false }); Coffre.effacer(CACHE); rendre(); }
  function init() {
    Coffre.lire(CACHE).then(c => { if (c && !D.suivi) { Object.assign(D, c, { pret: true }); rendre(); } });
    document.addEventListener("click", e => { const b = e.target.closest("[data-fact]"); if (b) action(b); });
    document.addEventListener("change", e => { if (e.target.id === "masquerF" && e.target.value) O.langues([...O.masquees(), e.target.value]); });
    $("#rechTxt").addEventListener("input", e => { if ($("#rechDlg").dataset.m === "films") chercher(e.target.value); });
    rendre();
  }
  return { init, ouvrir, fermer, rendre, ouvrirRecherche, fusion, suites, selection, passe, score, pour, D };
})();
if (typeof module !== "undefined") module.exports = Films;
