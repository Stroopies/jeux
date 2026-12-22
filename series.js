/* Dig — séries. Données privées (Firestore, une fois connecté) :
   dig/serie_liste = import du sheet ; dig/serie = écrit par le robot (IMDb + TVmaze) ; dig/serie_etat = actions de l'utilisateur, une entrée par série.
   Suivi à la saison : `vu` = dernière saison vue. */
const Series = (() => {
  const CACHE = "pioche.serie", PAS_NOUV = 20;
  const D = { liste: [], robot: null, etat: {}, m: null, limite: PAS_NOUV, pret: false };
  const LIB = { envie: "Envie", fini: "Vue", non: "Pas pour moi", repere: "Repérée" };
  const jour = () => new Date().toISOString().slice(0, 10);
  const dateFr = d => new Date(d + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

  // ---------- modèle ----------
  // Rassemble import, robot et actions : [{id, titre, serie, dates, s, n, vu, attendue, dateTexte, doute}]
  function fusion(liste, robot, etat) {
    const parCle = new Map((robot ? robot.fiches : []).map(f => [f.cle, f])), out = new Map();
    for (const t of liste) {
      const f = parCle.get(t.cle) || {}, lie = f.serie && f.confiance !== "doute", id = lie ? f.serie.id : "c:" + t.cle, e = etat[id] || {};
      const saisons = (f.dates || {}).saisons || 0;
      const vu = e.vu != null ? e.vu : t.sa ? t.sa - 1 : /1st season/i.test(t.o || "") ? 1 : t.s === "fini" ? saisons || null : null;
      out.set(id, { id, cle: t.cle, titre: lie ? f.serie.titre : t.t, serie: lie ? f.serie : null, dates: f.dates || null, s: t.s, n: t.n, vu, attendue: t.sa, dateTexte: t.d,
        doute: lie ? null : f.serie ? [f.serie, ...(f.autres || [])] : [], ...sansVide(e) });
    }
    for (const x of robot ? robot.nouveautes : []) {
      const e = etat[x.id];
      if (!out.has(x.id)) out.set(x.id, { id: x.id, titre: x.titre, serie: x, dates: x.dates, s: null, neuve: true, ...sansVide(e || {}) });
    }
    for (const [id, e] of Object.entries(etat)) if (!out.has(id) && e.titre && e.s) out.set(id, { id, serie: e.fiche || null, dates: null, ...e });
    return [...out.values()];
  }
  const sansVide = e => Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined));
  // Suite d'une série vue : 'sortie' (saison à rattraper), 'datee', 'annoncee' ou null
  function suite(x) {
    if (x.s !== "fini") return null;
    const d = x.dates || {}, vu = x.vu || 0;
    if (vu && d.saisons > vu) return { type: "sortie", saison: vu + 1, date: d.derniere };
    if (d.suite && d.suite.saison > vu) return { type: d.suite.date ? "datee" : "annoncee", saison: d.suite.saison, date: d.suite.date };
    if (x.attendue && x.attendue > vu) return { type: "annoncee", saison: x.attendue, texte: x.dateTexte };
    return null;
  }

  // ---------- rendu ----------
  const note1 = n => Number(n).toFixed(1).replace(".", ",");
  const votes = n => new Intl.NumberFormat("fr-FR").format(n);
  const image = x => (x.dates || {}).image || "";
  const affiche = x => `<div class="affiche">${image(x) ? `<img loading="lazy" src="${esc(image(x))}" alt="" onerror="this.remove()">` : ""}<span>${esc(x.titre)}</span></div>`;
  function infos(x) {
    const s = x.serie || {}, d = x.dates || {}, nb = d.saisons;
    return [s.annee, s.mini ? "mini-série" : nb ? `${nb} saison${nb > 1 ? "s" : ""}` : "", (s.genres || []).map(g => GENRES[g] || g).join(", ")].filter(Boolean).join(" · ");
  }
  const GENRES = { Comedy: "Comédie", Drama: "Drame", Crime: "Policier", Mystery: "Mystère", Action: "Action", Adventure: "Aventure", Fantasy: "Fantastique", "Sci-Fi": "Science-fiction", Horror: "Horreur", Documentary: "Documentaire", History: "Histoire", Biography: "Biographie", Family: "Famille", War: "Guerre", Music: "Musique", Animation: "Animation" };
  const bt = (act, txt, titre, on) => `<button class="act${on ? " on" : ""}" data-sact="${act}" title="${titre}" aria-label="${titre}">${txt}</button>`;
  function carteS(x) {
    const s = x.serie || {}, d = x.dates || {};
    return `<li class="card cs" data-sid="${esc(x.id)}">${affiche(x)}
      <div class="body"><div class="title">${esc(x.titre)}${x.s && x.s !== "repere" ? ` <span class="badge st">${LIB[x.s]}</span>` : ""}</div>
        <div class="sub">${esc(infos(x))}</div>
        ${s.note ? `<div class="noteS"><b>${note1(s.note)}</b> IMDb <span class="muted">· ${votes(s.votes)} votes</span></div>` : ""}
        ${d.debut && x.neuve ? `<div class="sub">Première diffusion : ${dateFr(d.debut)}</div>` : ""}
        <div class="sub">${s.id ? `<a href="https://www.imdb.com/title/${esc(s.id)}/" target="_blank" rel="noopener">IMDb</a>` : ""}${d.lien ? ` · <a href="${esc(d.lien)}" target="_blank" rel="noopener">TVmaze</a>` : ""}</div></div>
      <div class="side"><div class="acts">${bt("envie", "♡", "Envie", x.s === "envie")}${bt("vue", "✓", "Déjà vue", x.s === "fini")}${bt("non", "✕", "Pas pour moi", x.s === "non")}</div></div></li>`;
  }
  const ligne = (x, info, acts) => `<li data-sid="${esc(x.id)}"><span><strong>${esc(x.titre)}</strong> <span class="meta">${info}</span></span><span class="lacts">${acts}</span></li>`;
  const btp = (act, txt, plein) => `<button class="btn small${plein ? "" : " ghost"}" data-sact="${act}">${txt}</button>`;
  const bloc = (titre, n, html, ouvert) => n ? `<details class="bloc"${ouvert ? " open" : ""}><summary>${titre} <span class="hint">${n}</span></summary>${html}</details>` : "";
  // Les animés japonais auront leur onglet
  const anime = x => (x.serie.genres || []).includes("Animation") && (x.dates || {}).langue === "Japanese";
  const nouvelles = xs => xs.filter(x => x.neuve && !x.s && !anime(x)).sort((a, b) => ((b.dates || {}).debut || String(b.serie.annee)).localeCompare((a.dates || {}).debut || String(a.serie.annee)));

  function rendreS() {
    const el = $("#seriesCorps"), rail = $("#railSeries");
    if (!D.pret) {
      const m = D.m && D.m.NU.user ? "Chargement de tes séries…" : `Tes séries sont privées : <button class="lien" data-sact="connexion">connecte-toi</button> pour les voir.`;
      el.innerHTML = rail.innerHTML = `<p class="empty">${m}</p>`; return;
    }
    if (!D.robot) { el.innerHTML = rail.innerHTML = `<p class="empty">Le robot n'a pas encore préparé tes séries. Reviens dans quelques minutes.</p>`; return; }
    const xs = D.xs = fusion(D.liste, D.robot, D.etat), par = s => xs.filter(x => x.s === s), n0 = x => (x.serie || {}).note || 0;
    const suites = xs.map(x => ({ x, q: suite(x) })).filter(o => o.q);
    const sorties = suites.filter(o => o.q.type === "sortie"), venir = suites.filter(o => o.q.type !== "sortie")
      .sort((a, b) => (a.q.date || "9" + (a.q.texte || "z")).localeCompare(b.q.date || "9" + (b.q.texte || "z")));
    const doutes = xs.filter(x => x.doute && x.s !== "non"), neuves = nouvelles(xs), envies = par("envie"), vues = par("fini").sort((a, b) => (b.n || 0) - (a.n || 0));
    $("#nbSuites").textContent = sorties.length || "";
    rail.innerHTML = neuves.slice(0, 12).map(x => `<button class="vign" data-media="series">${affiche(x)}<span class="noteS"><b>${note1(x.serie.note)}</b> IMDb</span></button>`).join("") || `<p class="empty">Aucune nouveauté pour l'instant.</p>`;
    el.innerHTML =
      (doutes.length ? `<h2>À vérifier <span class="hint">Dig hésite sur ${doutes.length} titre(s)</span></h2><ul class="plain">${doutes.map(x => `<li data-sid="${esc(x.id)}"><span><strong>${esc(x.titre)}</strong></span><span class="lacts">${x.doute.map(c => `<button class="btn small ghost" data-sact="choix" data-imdb="${esc(c.id)}">${esc(c.titre)} (${c.annee || "?"}, ${note1(c.note)})</button>`).join("")}<button class="btn small ghost" data-sact="lien">Coller un lien IMDb</button></span></li>`).join("")}</ul>` : "") +
      (sorties.length ? `<h2>À rattraper <span class="hint">une suite est sortie</span></h2><ul class="plain">${sorties.map(({ x, q }) => ligne(x, `saison ${q.saison}${x.dates.saisons > q.saison ? ` à ${x.dates.saisons}` : ""} · tu as vu la ${x.vu}`, btp("saison", `Saison ${q.saison} vue`, true) + btp("stop", "J'arrête"))).join("")}</ul>` : "") +
      `<h2 class="gap">Nouveautés bien notées <span class="hint">${neuves.length} séries, 7,5 ou plus sur IMDb</span></h2><ol class="list">${neuves.slice(0, D.limite).map(carteS).join("") || `<li class="empty">Tu as tout trié.</li>`}</ol>` +
      (neuves.length > D.limite ? `<button class="btn ghost more" data-sact="plus">Afficher plus</button>` : "") +
      (venir.length ? `<h2 class="gap">Prochaines suites</h2><ul class="plain">${venir.map(({ x, q }) => ligne(x, `saison ${q.saison}`, `<span class="meta">${q.date ? dateFr(q.date) : q.texte && q.texte !== "?" ? esc(q.texte) : "sans date"}</span>`)).join("")}</ul>` : "") +
      `<h2 class="gap">Mes séries</h2>` +
      bloc("Envies", envies.length, `<ol class="list">${envies.sort((a, b) => n0(b) - n0(a)).map(carteS).join("")}</ol>`, true) +
      bloc("Repérées dans mon Google Sheet", par("repere").length, `<ol class="list">${par("repere").sort((a, b) => n0(b) - n0(a)).map(carteS).join("")}</ol>`) +
      bloc("Vues", vues.length, `<ul class="plain">${vues.map(x => ligne(x, x.vu && !(x.serie || {}).mini ? `saison ${x.vu}` : "", `<button class="btn small ghost" data-sact="noter">${x.n != null ? `★ ${fmt(x.n)}/10` : "☆ Noter"}</button>`)).join("")}</ul>`) +
      bloc("Écartées", par("non").length, `<ul class="plain">${par("non").map(x => ligne(x, "", btp("retablir", "Rétablir"))).join("")}</ul>`) +
      `<p class="meta">Information courtesy of IMDb (<a href="https://www.imdb.com" target="_blank" rel="noopener">imdb.com</a>). Used with permission. Dates et images : <a href="https://www.tvmaze.com" target="_blank" rel="noopener">TVmaze</a> (CC BY-SA). Mis à jour le ${new Date(D.robot.maj).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}.</p>`;
  }

  // ---------- actions ----------
  function maj(x, chgt, msg) {
    const avant = D.etat[x.id], e = { ...(avant || {}), ...chgt, titre: x.titre, maj: Date.now() };
    if (x.serie) e.fiche = x.serie;   // garde la fiche si la série sort de la liste des nouveautés
    ecrire(x.id, e);
    toast(msg, () => ecrire(x.id, avant ? { ...avant, maj: Date.now() } : { titre: x.titre, maj: Date.now(), efface: true }));
  }
  // Première rencontre d'une série vue : on retient ses saisons déjà sorties, pour repérer les suivantes
  function retenirVues() {
    const lot = {};
    for (const x of fusion(D.liste, D.robot, D.etat)) if (x.s === "fini" && x.serie && x.vu && (D.etat[x.id] || {}).vu == null) lot[x.id] = { ...(D.etat[x.id] || {}), titre: x.titre, vu: x.vu };
    if (!Object.keys(lot).length) return;
    Object.assign(D.etat, lot);
    D.m.ecrireEtats("serie", lot).catch(e => console.warn("Saisons vues non enregistrées", e));
  }
  function ecrire(id, e) {
    if (e.efface) delete D.etat[id]; else D.etat[id] = e;
    rendreS(); cacher();
    D.m.ecrireEtats("serie", { [id]: e.efface ? null : e }).catch(err => toast("Non enregistré : " + (err.message || err)));
  }
  async function lier(x, imdb) {
    const liste = D.liste.map(t => t.cle === x.cle ? { ...t, imdb } : t), s = (x.doute || []).find(c => c.id === imdb);
    try { await D.m.ecrireListe("serie", liste); } catch (e) { return toast("Non enregistré : " + (e.message || e)); }
    D.liste = liste;
    if (s) { const f = D.robot.fiches.find(f => f.cle === x.cle); if (f) { f.serie = s; f.confiance = "manuel"; } rendreS(); cacher(); }
    toast(s ? `${x.titre} relié à ${s.titre} (${s.annee})` : "Lien enregistré : le robot complétera la fiche à son prochain passage");
  }
  function action(b) {
    const act = b.dataset.sact;
    if (act === "connexion") return $("#cloudBtn").click();
    if (act === "plus") { D.limite += PAS_NOUV; return rendreS(); }
    const x = D.xs.find(y => y.id === b.closest("[data-sid]").dataset.sid); if (!x) return;
    const toutes = Math.max(x.vu || 0, (x.dates || {}).saisons || 1);
    if (act === "envie" || act === "non") { const off = x.s === act; return maj(x, { s: off ? null : act }, off ? `${x.titre} : retirée` : `${x.titre} : ${LIB[act]}`); }
    if (act === "retablir") return maj(x, { s: null }, `${x.titre} : rétablie`);
    if (act === "saison") return maj(x, { s: "fini", vu: x.vu + 1 }, `${x.titre} : saison ${x.vu + 1} vue`);
    if (act === "stop") return maj(x, { s: "fini", vu: x.dates.saisons }, `${x.titre} : Dig ne te proposera que les prochaines saisons`);
    if (act === "choix") return lier(x, b.dataset.imdb);
    if (act === "lien") { const m = (prompt("Lien ou numéro IMDb de la série :") || "").match(/tt\d{6,}/); return m ? lier(x, m[0]) : undefined; }
    if (act === "vue" || act === "noter") {
      const autres = D.xs.filter(y => y.id !== x.id && y.s === "fini" && y.n != null).map(y => ({ id: y.id, title: y.titre, note: y.n })).sort((p, q) => q.note - p.note);
      return demanderNote(x.id, false, { titre: x.titre, note: x.n, notes: autres, ok: n => maj(x, { s: "fini", n, vu: act === "vue" ? toutes : x.vu || toutes }, `${x.titre} notée ${n}/10`) });
    }
  }

  // ---------- données ----------
  function cacher() { try { localStorage.setItem(CACHE, JSON.stringify({ liste: D.liste, robot: D.robot, etat: D.etat })); } catch {} }
  function ouvrir(m) {   // appelé quand l'utilisateur est connecté
    if (D.m === m && D.suivi) return;
    D.m = m; D.suivi = m.suivreMedia("serie", (quoi, v) => {
      if (quoi === "liste") D.liste = (v && v.titres) || [];
      if (quoi === "robot") D.robot = v;
      if (quoi === "etat") D.etat = (v && v.series) || {};
      if (quoi === "erreur") return toast("Séries : " + v);
      (D.recu ||= new Set()).add(quoi);
      if (D.recu.size === 3) { D.pret = true; if (D.robot) retenirVues(); cacher(); }
      rendreS();
    });
  }
  function fermer() { if (D.suivi) D.suivi(); Object.assign(D, { suivi: null, recu: null, liste: [], robot: null, etat: {}, pret: false }); try { localStorage.removeItem(CACHE); } catch {} rendreS(); }
  function init() {
    try { const c = JSON.parse(localStorage.getItem(CACHE)); if (c) { Object.assign(D, c, { pret: true }); } } catch {}
    document.addEventListener("click", e => { const b = e.target.closest("[data-sact]"); if (b) action(b); });
    rendreS();
  }
  return { init, ouvrir, fermer, fusion, suite, D, rendre: rendreS };
})();
if (typeof module !== "undefined") module.exports = Series;
