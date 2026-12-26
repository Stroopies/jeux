// Captures (demande de Gaylor, 26/12/2026) : ses images des meilleurs moments, par jeu 18+, comme les chapitres préférés des mangas.
// Tout est privé (Firestore) : dig/captures_etat = { id: { g: jeu, titre, t: légende, d: date, maj } } ; image dans dig/capture_<id>, vignette dans dig/capture_<id>_m
const Captures = (() => {
  const { Coffre } = typeof Series !== "undefined" ? Series.outils : require("./series.js").outils;
  const CACHE = "pioche.captures", MINI = "pioche.mini.", MAX = 900000;   // un document Firestore est limité à 1 Mo
  const D = { etat: {}, pret: false, m: null, suivi: null, q: "", ouvert: false, envois: 0, choix: 0, cible: null, vue: null };
  const urls = new Map(), enRoute = new Map();   // images déjà chargées ; demandes en cours

  // ---------- modèle ----------
  // Une capture suit son jeu : « En développement » puis relié à Steam = même jeu (canon). Un jeu introuvable ou écarté n'est jamais montré
  const canon = xs => { const m = new Map(); for (const x of xs) for (const i of [x.id, x.cle]) if (i) m.set(i, x.j || x.id); return m; };
  const joue = x => x.e.s !== "non" && (x.e.s === "suivi" || x.n != null || !!x.e.aj);
  function parJeu(etat, xs) {
    const c = canon(xs), out = new Map();
    for (const [id, e] of Object.entries(etat)) { if (!e || !e.g) continue; const g = c.get(e.g) || e.g; if (!out.has(g)) out.set(g, []); out.get(g).push({ id, ...e }); }
    for (const l of out.values()) l.sort((a, b) => (a.d || 0) - (b.d || 0) || (a.id < b.id ? -1 : 1));
    return out;
  }
  const trier = l => l.sort((a, b) => (b.n ?? -1) - (a.n ?? -1) || a.titre.localeCompare(b.titre, "fr"));
  function jeux() {   // tous ses jeux 18+ joués ou suivis
    const out = new Map();
    for (const x of Dev.D.xs || []) if (joue(x)) out.set(x.j || x.id, { id: x.j || x.id, dev: x.j ? null : x.id, titre: x.titre, n: x.n, img: x.k.img });
    if (S.pret) {
      const ajoute = (id, n) => { if (mondeId(id) === "adultes") out.set(id, { id, titre: titreDe(id), n: n ?? null }); };
      for (const p of notesActuelles()) ajoute(p.id, p.note);
      for (const id of Object.keys(S.etat.jeux)) { const i = infoDe(id) || {}; if (["encours", "pause", "fini"].includes(i.statut)) ajoute(id, i.note ?? (S.finisBase.get(id) || {}).note); }
    }
    const c = canon(Dev.D.xs || []); for (const e of ajoutes(D.etat)) { const id = c.get(e.id) || e.id; if (!out.has(id)) out.set(id, { id, titre: e.titre, n: e.n ?? null, perso: true }); }
    return out;
  }
  // Jeux ajoutés par lui depuis VNDB, seulement pour ses captures : { jeu: 1, id, titre, img, n } sous la clé « jeu:<id> »
  const ajoutes = etat => Object.entries(etat).filter(([k, e]) => k.startsWith("jeu:") && e && e.jeu).map(([, e]) => e);
  const cle = id => canon(Dev.D.xs || []).get(id) || id;
  const de = id => parJeu(D.etat, Dev.D.xs || []).get(cle(id)) || [];

  // ---------- images ----------
  // Réduit sur l'appareil, avant l'envoi : 1920 px au plus, et moins de 900 Ko
  async function reduire(img, cote, qualite, max) {
    for (let c = cote, q = qualite, n = 0; n < 8; n++) {
      const r = Math.min(1, c / Math.max(img.width, img.height)), t = document.createElement("canvas"); t.width = Math.max(1, Math.round(img.width * r)); t.height = Math.max(1, Math.round(img.height * r));
      const x = t.getContext("2d"); x.fillStyle = "#000"; x.fillRect(0, 0, t.width, t.height); x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, t.width, t.height);
      const blob = type => new Promise(ok => t.toBlob(ok, type, q)); let b = await blob("image/webp"); if (!b || b.type !== "image/webp") b = await blob("image/jpeg");   // Safari n'écrit pas le WebP
      if (b && b.size <= max) return new Uint8Array(await b.arrayBuffer());
      if (q > 0.6) q -= 0.12; else c *= 0.8;
    }
    throw new Error("image trop lourde");
  }
  const enUrl = o => URL.createObjectURL(new Blob([o], { type: o[0] === 0xff ? "image/jpeg" : "image/webp" }));
  function image(id, mini) {
    const k = mini ? id + "_m" : id;
    if (urls.has(k)) return Promise.resolve(urls.get(k));
    if (!enRoute.has(k)) enRoute.set(k, (async () => {
      let o = mini ? await Coffre.lire(MINI + id) : null;
      if (!o) { if (!D.m) throw new Error("connexion en cours"); o = await D.m.lireCapture(k); if (!o) throw new Error("image absente"); if (mini) Coffre.ecrire(MINI + id, o); }
      const u = enUrl(o); urls.set(k, u); return u;
    })().finally(() => enRoute.delete(k)));
    return enRoute.get(k);
  }
  const vu = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(l => { for (const e of l) if (e.isIntersecting) { vu.unobserve(e.target); montrer(e.target); } }, { rootMargin: "300px" });
  const montrer = i => image(i.dataset.mini, true).then(u => { i.src = u; }).catch(() => { i.dataset.rate = "1"; });   // retentée au prochain affichage
  const peupler = () => { for (const i of document.querySelectorAll("img[data-mini]:not([src])")) vu.observe(i); };

  // ---------- ajout ----------
  const delai = (p, ms) => Promise.race([p, new Promise((_, non) => setTimeout(() => non(new Error("connexion trop lente ou absente")), ms))]);
  async function ajouter(g, fichiers) {
    const l = [...fichiers].filter(f => /^image\//.test(f.type) || /\.(png|jpe?g|webp|bmp|avif)$/i.test(f.name || "")); if (!l.length) return toast("Aucune image trouvée");
    if (!D.m || !D.m.NU.user) return toast("Connexion en cours, réessaie dans un instant");
    const j = jeux().get(g), titre = j ? j.titre : titreDe(g); let faits = 0, erreur = ""; D.envois += l.length;
    for (const f of l) {
      toast(`Envoi ${faits + 1}/${l.length}…`);
      try {
        const b = await createImageBitmap(f).catch(() => { throw new Error("format d'image non lu"); }), grande = await reduire(b, 1920, 0.84, MAX), mini = await reduire(b, 480, 0.78, 60000); b.close();
        const d = Date.now(), id = d.toString(36) + Math.random().toString(36).slice(2, 7), e = { g, titre, d, maj: d };
        await delai(D.m.ecrireCapture(id, grande, mini), 60000); await delai(D.m.ecrireEtats("captures", { [id]: e }), 60000);
        urls.set(id + "_m", enUrl(mini)); Coffre.ecrire(MINI + id, mini); D.etat = { ...D.etat, [id]: e }; faits++; cacher(); rafraichir();
      } catch (e) { erreur = e.message || String(e); } finally { D.envois--; }
    }
    toast(erreur ? `${faits}/${l.length} enregistrée${faits > 1 ? "s" : ""} : ${erreur}` : `${titre} : ${faits} capture${faits > 1 ? "s" : ""} ajoutée${faits > 1 ? "s" : ""}`);
  }
  function demander(g) {
    D.cible = g; if (matchMedia("(pointer:coarse)").matches) return choisir();   // téléphone : la galerie tout de suite
    const j = jeux().get(g); $("#captATitre").textContent = j ? j.titre : titreDe(g); $("#captAjout").showModal();
  }
  function choisir() { D.choix = Date.now(); $("#captFichier").value = ""; $("#captFichier").click(); }
  const occupe = () => D.envois > 0 || Date.now() - D.choix < 600000;   // l'appli ne se recharge pas pendant un choix ou un envoi

  // ---------- affichage ----------
  const vignette = c => { const u = urls.get(c.id + "_m"); return `<button class="capt" data-cact="voir" data-v="${esc(c.id)}" aria-label="${esc(c.t || "Voir la capture")}"${c.t ? ` title="${esc(c.t)}"` : ""}><img data-mini="${esc(c.id)}"${u ? ` src="${u}"` : ""} alt="">${c.t ? `<span>${esc(c.t)}</span>` : ""}</button>`; };
  const bande = (g, l = de(g)) => `<div class="capts" data-cg="${esc(cle(g))}">${l.map(vignette).join("")}<button class="capt ajout" data-cact="ajouter">＋ Capture</button></div>`;
  const noteJ = j => (j.perso ? `<span class="persoCapt"><button class="btn small ghost" data-cact="noter" data-v="${esc(j.id)}">${j.n != null ? `★ ${fmt(j.n)}/10` : "☆ Noter"}</button><button class="btn small ghost" data-cact="retirer" data-v="${esc(j.id)}" aria-label="Retirer ${esc(j.titre)}">✕</button></span>` : `<span class="meta">${j.n != null ? `★ ${fmt(j.n)}` : ""}</span>`);
  const carte = (j, l) => `<li class="carteCapt"><div class="teteFav"><button class="titreS" data-cact="fiche" data-v="${esc(j.id)}">${esc(j.titre)}</button>${noteJ(j)}</div>${bande(j.id, l)}</li>`;
  function rendre() {
    const o = $("#ongletCapt"); if (!o) return;
    o.hidden = S.monde !== "adultes"; if (o.hidden) { if ($("#captures").classList.contains("on")) $('#tabs [data-tab="aujourdhui"]').click(); return; }
    if (!$("#captures").classList.contains("on")) return;
    if (!D.pret) { $("#captListe").innerHTML = `<p class="empty">${dejaConnecte() ? "Chargement…" : "Tes captures sont privées : connecte-toi pour les voir."}</p>`; return; }
    const js = jeux(), par = parJeu(D.etat, Dev.D.xs || []), q = plat(D.q), ok = j => !q || plat(j.titre).includes(q), tous = trier([...js.values()].filter(ok)), avec = tous.filter(j => par.has(j.id)), sans = tous.filter(j => !par.has(j.id)), ouvert = D.ouvert || !!q || !avec.length;
    $("#captListe").innerHTML = (avec.length ? `<ul class="plain">${avec.map(j => carte(j, par.get(j.id))).join("")}</ul>` : q ? "" : `<p class="empty">Aucune capture pour l'instant. Choisis un jeu ci-dessous.</p>`) +
      (sans.length ? `<details class="bloc" ${ouvert ? "open" : ""}><summary data-cact="sans">${sans.length} jeu${sans.length > 1 ? "x" : ""} sans capture</summary>${ouvert ? `<ul class="plain sansCapt">${sans.map(j => `<li data-cg="${esc(j.id)}"><button class="titreS" data-cact="fiche" data-v="${esc(j.id)}">${esc(j.titre)}</button>${noteJ(j)}<button class="btn small ghost" data-cact="ajouter">＋ Capture</button></li>`).join("")}</ul>` : ""}</details>` : avec.length ? "" : `<p class="empty">Aucun jeu à ce nom.</p>`);
    peupler();
  }
  const plat = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  function rafraichir() {
    rendre(); for (const b of document.querySelectorAll("#ficheCorps [data-cg]")) b.outerHTML = bande(b.dataset.cg); peupler();
  }

  // ---------- ajouter un jeu absent de Dig ----------
  async function chercher() {
    const q = $("#captJNom").value.trim(), z = $("#captJListe"); if (q.length < 2) return; z.innerHTML = `<p class="meta">Recherche…</p>`;
    try {
      const r = await Dev.chercherVN(q); if ($("#captJNom").value.trim() !== q) return; D.trouves = r.l;
      z.innerHTML = (r.l.length ? `<ul class="plain">${r.l.map(j => `<li><button class="trouveCapt" data-cact="prendre" data-v="${esc(j.id)}"><b>${esc(j.t)}</b><span class="meta">${esc([j.cr, j.d].filter(Boolean).join(", "))}</span></button></li>`).join("")}</ul>` : `<p class="empty">Aucun jeu trouvé.</p>`) + (r.ecartes ? `<p class="meta">${r.ecartes} résultat${r.ecartes > 1 ? "s" : ""} écarté${r.ecartes > 1 ? "s" : ""} : évoque${r.ecartes > 1 ? "nt" : ""} des personnages mineurs.</p>` : "");
    } catch (e) { z.innerHTML = `<p class="empty">Recherche impossible : ${esc(e.message || e)}</p>`; }
  }

  // ---------- visionneuse ----------
  function voir(id) {
    const c = D.etat[id]; if (!c) return $("#captDlg").close();
    const l = de(c.g), i = l.findIndex(x => x.id === id), img = $("#captImg"); D.vue = id;
    $("#captTitre").textContent = c.titre || titreDe(c.g); $("#captNb").textContent = `${i + 1} / ${l.length}`; $("#captTxt").value = c.t || "";
    $("#captAvant").disabled = $("#captApres").disabled = l.length < 2; img.src = urls.get(id) || urls.get(id + "_m") || ""; img.alt = c.t || "";
    if (!$("#captDlg").open) $("#captDlg").showModal();
    image(id).then(u => { if (D.vue === id) img.src = u; }).catch(e => { if (D.vue === id) toast("Image indisponible : " + (e.message || e)); });
  }
  function bouger(pas) { legende(); const l = de(D.etat[D.vue].g), i = l.findIndex(x => x.id === D.vue); voir(l[(i + pas + l.length) % l.length].id); }
  function ecrire(id, e) { D.etat = { ...D.etat }; if (e) D.etat[id] = e; else delete D.etat[id]; cacher(); rafraichir(); return D.m.ecrireEtats("captures", { [id]: e }).catch(x => toast("Non enregistré : " + (x.message || x))); }
  function legende() { const c = D.etat[D.vue], t = $("#captTxt").value.trim(); if (c && t !== (c.t || "")) ecrire(D.vue, { ...c, t, maj: Date.now() }); }
  function supprimer() {   // demandé d'abord : le bouton « Annuler » des messages est inaccessible derrière une fenêtre
    if (!D.m || !D.m.NU.user) return toast("Connexion en cours, réessaie dans un instant");
    if (!confirm("Supprimer cette capture pour de bon ?")) return;
    const id = D.vue, l = de(D.etat[id].g), i = l.findIndex(x => x.id === id), suite = l[i + 1] || l[i - 1]; D.vue = null;
    ecrire(id, null).then(() => D.m.effacerCapture(id)).catch(() => {}); Coffre.effacer(MINI + id);
    if (suite) voir(suite.id); else $("#captDlg").close();
  }

  function action(b) {
    const { cact: a, v } = b.dataset, g = (b.closest("[data-cg]") || { dataset: {} }).dataset.cg;
    if (a === "ajouter") return demander(g);
    if (a === "voir") return voir(v);
    if (a === "sans") return void (D.ouvert = !D.ouvert, setTimeout(rendre));
    if (a === "jeu") { if (!D.m) return toast("Connecte-toi pour enregistrer"); $("#captJNom").value = D.q; $("#captJListe").innerHTML = ""; $("#captJeu").showModal(); $("#captJNom").focus(); if (D.q) chercher(); return; }
    if (a === "prendre") {
      const j = D.trouves.find(j => j.id === v), deja = jeux().get(cle(v)); $("#captJeu").close(); D.q = $("#captCherche").value = "";
      if (!deja) ecrire("jeu:" + v, { jeu: 1, id: v, titre: j.t, img: j.img || null, n: null, maj: Date.now() }); rendre(); return demander(cle(v));
    }
    const p = D.etat["jeu:" + v];
    if (a === "noter") return demanderNote(v, false, { titre: p.titre, note: p.n, ok: n => { ecrire("jeu:" + v, { ...p, n, maj: Date.now() }); toast(`${p.titre} noté ${n}/10`); } });
    if (a === "retirer") { if (de(v).length) return toast("Supprime d'abord ses captures"); ecrire("jeu:" + v, null); return toast(`${p.titre} retiré`, () => ecrire("jeu:" + v, p)); }
    if (a === "fiche" && p && !(Dev.D.xs || []).some(x => x.id === v && joue(x))) return window.open(`https://vndb.org/${encodeURIComponent(v.slice(2))}`, "_blank", "noopener");
    if (a === "fiche") { const x = (Dev.D.xs || []).find(x => x.id === v && !x.j); return x ? Dev.fiche(x) : ficheJeu(v); }
  }
  function cacher() { return Coffre.ecrire(CACHE, { etat: D.etat }); }
  function ouvrir(m) {
    if (D.suivi) return; D.m = m;
    D.suivi = m.suivreMedia("captures", (quoi, v) => {
      if (quoi === "erreur") return toast("Captures : " + v);
      if (quoi !== "etat") return; D.etat = (v && v.series) || {}; D.pret = true; cacher(); rafraichir();
    });
  }
  function fermer() {
    if (D.suivi) D.suivi(); for (const id of Object.keys(D.etat)) Coffre.effacer(MINI + id); for (const u of urls.values()) URL.revokeObjectURL(u);
    urls.clear(); Coffre.effacer(CACHE); Object.assign(D, { suivi: null, m: null, etat: {}, pret: false }); rendre();
  }
  function init() {
    Coffre.lire(CACHE).then(c => { if (c && !D.suivi) { D.etat = c.etat; D.pret = true; rafraichir(); } });
    document.addEventListener("click", e => { const b = e.target.closest("[data-cact]"); if (b) action(b); });
    $("#captCherche").addEventListener("input", e => { D.q = e.target.value; rendre(); });
    $("#captJeu form").addEventListener("submit", e => { if (e.submitter && e.submitter.value === "cancel") return; e.preventDefault(); chercher(); });
    $("#captFichier").addEventListener("change", e => { D.choix = 0; const f = [...e.target.files]; if ($("#captAjout").open) $("#captAjout").close(); if (f.length) ajouter(D.cible, f); });
    $("#captFichier").addEventListener("cancel", () => { D.choix = 0; });
    $("#captChoisir").addEventListener("click", choisir);
    // Coller une image : dans la fenêtre d'ajout, ou dans la fiche d'un jeu
    document.addEventListener("paste", e => {
      const f = [...(e.clipboardData || {}).files || []].filter(x => /^image\//.test(x.type)), z = $("#ficheDlg").open && $("#ficheCorps [data-cg]"), g = $("#captAjout").open ? D.cible : z && z.dataset.cg;
      if (!f.length || !g) return; e.preventDefault(); if ($("#captAjout").open) $("#captAjout").close(); ajouter(g, f);
    });
    // Glisser des images sur un jeu ou dans la fenêtre d'ajout
    const zone = e => (e.dataTransfer && [...e.dataTransfer.types].includes("Files") ? e.target.closest("[data-cg], #captAjout") : null);
    document.addEventListener("dragover", e => { if (zone(e)) e.preventDefault(); });
    document.addEventListener("drop", e => { const z = zone(e); if (!z) return; e.preventDefault(); const g = z.dataset.cg || D.cible; if ($("#captAjout").open) $("#captAjout").close(); ajouter(g, e.dataTransfer.files); });
    $("#captAvant").addEventListener("click", () => bouger(-1)); $("#captApres").addEventListener("click", () => bouger(1)); $("#captOter").addEventListener("click", supprimer);
    $("#captDlg").addEventListener("keydown", e => { if (e.target.id !== "captTxt" && /^Arrow(Left|Right)$/.test(e.key) && de(D.etat[D.vue].g).length > 1) bouger(e.key === "ArrowLeft" ? -1 : 1); });
    $("#captTxt").addEventListener("change", legende);
    $("#captDlg").addEventListener("close", () => { if (D.vue) legende(); D.vue = null; $("#captImg").removeAttribute("src"); });
    let x0 = null; $("#captImg").addEventListener("touchstart", e => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
    $("#captImg").addEventListener("touchend", e => { const d = x0 == null ? 0 : e.changedTouches[0].clientX - x0; if (Math.abs(d) > 50 && de(D.etat[D.vue].g).length > 1) bouger(d > 0 ? -1 : 1); }, { passive: true });
    rendre();
  }
  return { init, ouvrir, fermer, rendre, bande, peupler, occupe, ajoutes, canon, parJeu, trier, joue, D };
})();
if (typeof module !== "undefined") module.exports = Captures;
