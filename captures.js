// Captures (demande de Gaylor, 26/12/2026) : ses images des meilleurs moments, par jeu 18+, comme les chapitres préférés des mangas.
// Tout est privé (Firestore) : dig/captures_etat = { id: { g: jeu, titre, t: légende, d: date, maj } } ; image dans dig/capture_<id>, vignette dans dig/capture_<id>_m
const Captures = (() => {
  const { Coffre } = typeof Series !== "undefined" ? Series.outils : require("./series.js").outils;
  const CACHE = "pioche.captures", MINI = "pioche.mini.", MAX = 900000, MAX_GIF = 20e6, MAX_IMG = 4e6, PLEIN = 7e8;   // un document Firestore est limité à 1 Mo ; un GIF, gardé tel quel, en prend plusieurs (`p`)
  const D = { etat: {}, pret: false, m: null, suivi: null, q: "", ouvert: false, envois: 0, choix: 0, cible: null, vue: null };
  const urls = new Map(), enRoute = new Map();   // images déjà chargées ; demandes en cours

  // ---------- modèle ----------
  // Une capture suit son jeu : « En développement » puis relié à Steam = même jeu (canon). Un jeu introuvable ou écarté n'est jamais montré
  const canon = xs => { const m = new Map(); for (const x of xs) for (const i of [x.id, x.cle]) if (i) m.set(i, x.j || x.id); return m; };
  const joue = x => x.e.s !== "non" && (x.e.s === "suivi" || x.n != null || !!x.e.aj);
  function parJeu(etat, xs) {
    const c = canon(xs), out = new Map();
    for (const [id, e] of Object.entries(etat)) { if (!e || !e.g) continue; const g = c.get(e.g) || e.g; if (!out.has(g)) out.set(g, []); out.get(g).push({ id, ...e }); }
    for (const l of out.values()) l.sort((a, b) => (a.o ?? 1e9) - (b.o ?? 1e9) || (a.d || 0) - (b.d || 0) || (a.id < b.id ? -1 : 1));   // `o` : ordre choisi par lui ; les nouvelles à la fin
    return out;
  }
  // Déplace une capture à la place `vers` ; rend seulement celles dont le rang change
  function ranger(l, id, vers) {
    const ids = l.map(c => c.id).filter(i => i !== id); ids.splice(Math.max(0, Math.min(ids.length, vers)), 0, id);
    return ids.map((i, o) => [i, o]).filter(([i, o]) => l.find(c => c.id === i).o !== o);
  }
  const trier = l => l.sort((a, b) => (b.n ?? -1) - (a.n ?? -1) || a.titre.localeCompare(b.titre, "fr"));
  function jeux() {   // tous ses jeux 18+ joués ou suivis
    const out = new Map();
    for (const x of Dev.D.xs || []) if (joue(x)) out.set(x.j || x.id, { id: x.j || x.id, dev: x.j ? null : x.id, titre: x.j ? titreDe(x.j) : x.titre, autre: x.autre || (x.j ? x.titre : ""), n: x.n, img: x.k.img });   // relié à Steam : son vrai titre, et celui de son suivi (« FallenDoll ») reste cherchable
    if (S.pret) {
      const ajoute = (id, n) => { if (mondeId(id) === "adultes") out.set(id, { id, titre: titreDe(id), autre: (out.get(id) || {}).autre, n: n ?? null }); };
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
  // Qualité d'origine (demande de Gaylor, 27/12/2026 : ses images étaient moins nettes en plein écran). JPEG et WebP : le fichier tel quel ;
  // PNG : WebP sans perte, mêmes pixels en plus léger. Trop lourd, ou espace bien rempli : très légère compression
  async function fidele(f, img, serre) {
    const o = new Uint8Array(await f.arrayBuffer()), type = o[0] === 0xff ? "jpeg" : o[0] === 0x89 ? "png" : String.fromCharCode(...o.slice(8, 12)) === "WEBP" ? "webp" : "";
    if (!serre && Math.max(img.width, img.height) <= 3840) {
      if (/jpeg|webp/.test(type) && o.length <= MAX_IMG) return o;
      const t = document.createElement("canvas"); t.width = img.width; t.height = img.height; const x = t.getContext("2d"); x.fillStyle = "#000"; x.fillRect(0, 0, t.width, t.height); x.drawImage(img, 0, 0);
      const b = await new Promise(ok => t.toBlob(ok, "image/webp", 1)), l = [b && b.type === "image/webp" ? new Uint8Array(await b.arrayBuffer()) : null, type === "png" ? o : null].filter(y => y && y.length <= MAX_IMG).sort((a, z) => a.length - z.length);
      if (l.length) return l[0];
    }
    return reduire(img, serre ? 1920 : 3840, 0.95, serre ? 1e6 : MAX_IMG);
  }
  // Même image qu'une ancienne capture compressée (sans `q`) du même jeu ? Écart faible sur chaque point d'une version réduite, sinon c'est une autre image
  const empreinte = img => { const t = document.createElement("canvas"); t.width = 96; t.height = 54; const x = t.getContext("2d", { willReadFrequently: true }); x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, 96, 54); return x.getImageData(0, 0, 96, 54).data; };
  const ecartMax = (a, b) => { let m = 0; for (let i = 0; i < a.length; i++) if (i % 4 !== 3) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
  async function jumelle(g, img) {
    const e = empreinte(img); let mieux = null;
    for (const c of de(g)) {
      if (c.q || c.gif) continue;
      try { const b = await createImageBitmap(await (await fetch(await image(c.id))).blob()), d = Math.abs(b.width / b.height - img.width / img.height) > 0.02 ? 99 : ecartMax(e, empreinte(b)); b.close(); if (d < 10 && (!mieux || d < mieux.d)) mieux = { d, c }; } catch {}
    }
    return mieux && mieux.c;
  }
  const enUrl = o => URL.createObjectURL(new Blob([o], { type: { 0xff: "image/jpeg", 0x47: "image/gif", 0x89: "image/png", 0x1a: "video/webm" }[o[0]] || "image/webp" }));
  // GIF, ou WebP animé (« ANIM » dans son en-tête) : à garder tel quel, sinon il deviendrait une image fixe
  const anime = o => { const t = String.fromCharCode(...o.slice(0, 64)); return t.startsWith("GIF8") || t.startsWith("RIFF") && t.slice(8, 12) === "WEBP" && t.includes("ANIM"); };
  function image(id, mini) {
    const k = mini ? id + "_m" : id;
    if (urls.has(k)) return Promise.resolve(urls.get(k));
    if (!enRoute.has(k)) enRoute.set(k, (async () => {
      let o = mini ? await Coffre.lire(MINI + id) : await Copies.lire(id);
      if (!o) { if (!D.m) throw new Error("connexion en cours"); o = await D.m.lireCapture(k, mini ? 1 : (D.etat[id] || {}).p); if (!o) throw new Error("image absente"); if (mini) Coffre.ecrire(MINI + id, o); else Copies.garder(id, o).then(Copies.afficher, e => console.warn("Copie", e)); }
      const u = enUrl(o); urls.set(k, u); return u;
    })().finally(() => enRoute.delete(k)));
    return enRoute.get(k);
  }
  const vu = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(l => { for (const e of l) if (e.isIntersecting) { vu.unobserve(e.target); montrer(e.target); } }, { rootMargin: "300px" });
  const montrer = i => image(i.dataset.mini, true).then(u => { i.src = u; }).catch(() => { i.dataset.rate = "1"; });   // retentée au prochain affichage
  const peupler = () => { for (const i of document.querySelectorAll("img[data-mini]:not([src])")) vu.observe(i); };

  // ---------- ajout ----------
  const delai = (p, ms) => Promise.race([p, new Promise((_, non) => setTimeout(() => non(new Error("connexion trop lente ou absente")), ms))]);
  const film = f => /^video\//.test(f.type) || /\.(mp4|m4v|mov|mkv|webm|ts)$/i.test(f.name || "");
  // Enregistre une capture prête : image ou animation, vignette, détails
  async function enregistrer(g, titre, grande, mini, plus) {
    const d = Date.now(), id = d.toString(36) + Math.random().toString(36).slice(2, 7), p = Math.ceil(grande.length / MAX), e = { g, titre, d, maj: d, z: grande.length + mini.length, ...plus, ...(p > 1 ? { p } : {}) };
    await delai(D.m.ecrireCapture(id, grande, mini), 60000 * p).catch(x => { D.m.effacerCapture(id, p).catch(() => {}); throw x; }); return [id, e];
  }
  const noter = (id, e, mini, grande) => { Copies.garder(id, grande).catch(x => console.warn("Copie", x)).then(Copies.programmer); urls.set(id + "_m", enUrl(mini)); Coffre.ecrire(MINI + id, mini); D.etat = { ...D.etat, [id]: e }; };
  // Une vidéo passe par l'assistant (clip.js), qui rend une animation WebM ; `une` : jouée une seule fois
  function depuisVideo(g, f) {
    const j = jeux().get(g), titre = j ? j.titre : titreDe(g);
    return Clip.ouvrir(f, titre, async ({ o, une, image }) => {
      D.envois++; toast("Envoi de l'animation…");
      try {
        const mini = await reduire(image, 480, 0.78, 60000), [id, e] = await enregistrer(g, titre, o, mini, { gif: 1, vid: 1, ...(une ? { une: 1 } : {}) }); await delai(D.m.ecrireEtats("captures", { [id]: e }), 60000);
        noter(id, e, mini, o); cacher(); rafraichir(); toast(`${titre} : animation ajoutée`);
      } catch (e) { toast("Animation non enregistrée : " + (e.message || e)); } finally { image.close(); D.envois--; }
    });
  }
  async function ajouter(g, fichiers) {
    const films = [...fichiers].filter(film); if (films.length) { if (!D.m || !D.m.NU.user) return toast("Connexion en cours, réessaie dans un instant"); if (fichiers.length > 1) toast("Une vidéo à la fois : les autres fichiers sont ignorés"); return depuisVideo(g, films[0]); }
    const l = [...fichiers].filter(f => /^image\//.test(f.type) || /\.(png|jpe?g|webp|bmp|avif|gif)$/i.test(f.name || "")); if (!l.length) return toast("Aucune image trouvée");
    if (!D.m || !D.m.NU.user) return toast("Connexion en cours, réessaie dans un instant");
    const j = jeux().get(g), titre = j ? j.titre : titreDe(g); let faits = 0, refaites = 0, erreur = ""; D.envois += l.length;
    for (const f of l) {
      toast(`Envoi ${faits + 1}/${l.length}…`);
      try {
        const b = await createImageBitmap(f).catch(() => { throw new Error("format d'image non lu"); }), brut = f.size <= 100e6 && /gif|webp/i.test(f.type) ? new Uint8Array(await f.arrayBuffer()) : null, bouge = !!brut && anime(brut);
        let anim = bouge ? brut : null, vid = false;
        if (bouge) {   // en vidéo : bien plus léger, même animation ; sinon le GIF tel quel
          toast(`Allègement du GIF ${faits + 1}/${l.length}…`); const v = await GifVideo.convertir(brut, brut[0] === 0x47 ? "image/gif" : "image/webp").catch(x => (console.warn("GIF gardé tel quel", x), null));
          if (v && v.length < brut.length * 0.9) { anim = v; vid = true; }
          if (anim.length > MAX_GIF) { b.close(); throw new Error("animation de plus de 20 Mo"); }
        }
        const vieille = bouge ? null : await jumelle(g, b), grande = bouge ? anim : await fidele(f, b, place(D.etat) > PLEIN), mini = await reduire(b, 480, 0.78, 60000); b.close();
        const [id, e] = await enregistrer(g, titre, grande, mini, { ...(bouge ? { gif: 1 } : { q: 1 }), ...(vieille ? { d: vieille.d, ...(vieille.o != null ? { o: vieille.o } : {}), ...(vieille.t ? { t: vieille.t } : {}) } : {}), ...(vid ? { vid: 1 } : {}) });
        await delai(D.m.ecrireEtats("captures", { [id]: e, ...(vieille ? { [vieille.id]: null } : {}) }), 60000);
        noter(id, e, mini, grande); faits++;
        if (vieille) { delete D.etat[vieille.id]; refaites++; Coffre.effacer(MINI + vieille.id); D.m.effacerCapture(vieille.id, vieille.p).catch(() => {}); } cacher(); rafraichir();
      } catch (e) { erreur = e.message || String(e); } finally { D.envois--; }
    }
    toast(erreur ? `${faits}/${l.length} enregistrée${faits > 1 ? "s" : ""} : ${erreur}` : `${titre} : ${faits} capture${faits > 1 ? "s" : ""} ajoutée${faits > 1 ? "s" : ""}${refaites ? `, dont ${refaites} remplacée${refaites > 1 ? "s" : ""} en meilleure qualité` : ""}`);
  }
  function demander(g) {
    D.cible = g; if (matchMedia("(pointer:coarse)").matches) return choisir();   // téléphone : la galerie tout de suite
    const j = jeux().get(g); $("#captATitre").textContent = j ? j.titre : titreDe(g); $("#captAjout").showModal();
  }
  function choisir() { D.choix = Date.now(); $("#captFichier").value = ""; $("#captFichier").click(); }
  const occupe = () => D.envois > 0 || Date.now() - D.choix < 600000;   // l'appli ne se recharge pas pendant un choix ou un envoi

  // ---------- affichage ----------
  const vignette = c => { const u = urls.get(c.id + "_m"); return `<button class="capt" draggable="true" data-cact="voir" data-v="${esc(c.id)}" aria-label="${esc(c.t || "Voir la capture")}"${c.t ? ` title="${esc(c.t)}"` : ""}><img data-mini="${esc(c.id)}"${u ? ` src="${u}"` : ""} alt="" draggable="false">${c.gif ? `<i>GIF</i>` : ""}${c.t ? `<span>${esc(c.t)}</span>` : ""}</button>`; };
  const bande = (g, l = de(g)) => `<div class="capts" data-cg="${esc(cle(g))}">${l.map(vignette).join("")}<button class="capt ajout" data-cact="ajouter">＋ Capture</button></div>`;
  const btNote = j => `<button class="btn small ghost" data-cact="noter" data-v="${esc(j.id)}">${j.n != null ? `★ ${fmt(j.n)}/10` : "☆ Noter"}</button>`;   // tout jeu se note ici (demande de Gaylor, 27/12/2026)
  const noteJ = j => (j.perso ? `<span class="persoCapt">${btNote(j)}<button class="btn small ghost" data-cact="retirer" data-v="${esc(j.id)}" aria-label="Retirer ${esc(j.titre)}">✕</button></span>` : btNote(j));
  const nom = j => (j.perso && j.id.startsWith("x:") ? `<b class="titreS">${esc(j.titre)}</b>` : `<button class="titreS" data-cact="fiche" data-v="${esc(j.id)}">${esc(j.titre)}</button>`);   // ajouté à la main : pas de fiche
  const carte = (j, l) => `<li class="carteCapt"><div class="teteFav">${nom(j)}${noteJ(j)}</div>${bande(j.id, l)}</li>`;
  function rendre() {
    const o = $("#ongletCapt"); if (!o) return;
    o.hidden = S.monde !== "adultes"; if (o.hidden) { if ($("#captures").classList.contains("on")) $('#tabs [data-tab="aujourdhui"]').click(); return; }
    if (!$("#captures").classList.contains("on")) return;
    if (!D.pret) { $("#captListe").innerHTML = `<p class="empty">${dejaConnecte() ? "Chargement…" : "Tes captures sont privées : connecte-toi pour les voir."}</p>`; return; }
    const js = jeux(), par = parJeu(D.etat, Dev.D.xs || []), q = plat(D.q), ok = j => !q || plat(j.titre).includes(q) || plat(j.autre).includes(q), tous = trier([...js.values()].filter(ok)), avec = tous.filter(j => par.has(j.id)), sans = tous.filter(j => !par.has(j.id)), ouvert = D.ouvert || !!q || !avec.length;
    $("#captListe").innerHTML = (avec.length ? `<ul class="plain">${avec.map(j => carte(j, par.get(j.id))).join("")}</ul>` : q ? "" : `<p class="empty">Aucune capture pour l'instant. Choisis un jeu ci-dessous.</p>`) +
      (sans.length ? `<details class="bloc" ${ouvert ? "open" : ""}><summary data-cact="sans">${sans.length} jeu${sans.length > 1 ? "x" : ""} sans capture</summary>${ouvert ? `<ul class="plain sansCapt">${sans.map(j => `<li data-cg="${esc(j.id)}">${nom(j)}${noteJ(j)}<button class="btn small ghost" data-cact="ajouter">＋ Capture</button></li>`).join("")}</ul>` : ""}</details>` : avec.length ? "" : `<p class="empty">Aucun jeu à ce nom.</p>`);
    const z = place(D.etat); $("#captPlace").textContent = z ? `Place utilisée : ${z < 1e7 ? fmt(z / 1e6, 1) : Math.round(z / 1e6)} Mo sur environ 950.` : "";
    peupler(); Copies.afficher();
  }
  // Place prise par ses captures ; les catalogues de Dig n'en prennent qu'une vingtaine de Mo, toujours remplacés (mesuré le 26/12/2026)
  const place = etat => Object.values(etat).filter(e => e && e.g).reduce((s, e) => s + (e.z || 1e5), 0);
  const plat = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  function rafraichir() {
    rendre(); for (const b of document.querySelectorAll("#ficheCorps [data-cg]")) b.outerHTML = bande(b.dataset.cg); peupler();
  }

  // ---------- ajouter un jeu absent de Dig ----------
  // Jeux 18+ de Steam que Dig connaît, sortis ou à venir (demande de Gaylor, 27/12/2026 : « Operation Lovecraft », pas encore sorti, était introuvable).
  // Même filtre que VNDB, et un titre refusé par VNDB l'est ici aussi
  function surSteam(q, l, refuses = []) {
    const p = plat(q), non = new Set(refuses.map(plat)), vus = new Set(); if (p.length < 2 || Dev.evoqueMineurs([], q)) return { l: [], ecartes: 0, refuses: [] };
    const ok = l.filter(g => /^s\d+$/.test(g.id) && plat(g.title).includes(p) && !vus.has(g.id) && vus.add(g.id)), bons = ok.filter(g => !non.has(plat(g.title)) && !Dev.evoqueMineurs(g.tags || [], `${g.title} ${g.texte || ""}`));
    return { l: bons.sort((a, b) => a.title.length - b.title.length).slice(0, 8).map(g => ({ id: g.id, t: g.title, cr: "Steam", d: (g.date || "").slice(0, 4) || (g.avenir ? "pas encore sorti" : ""), img: g.image })), ecartes: ok.filter(g => !bons.includes(g) && !non.has(plat(g.title))).length, refuses: ok.filter(g => !bons.includes(g)).map(g => g.title) };
  }
  // Jeu introuvable, ajouté avec le seul nom tapé (demande de Gaylor, 27/12/2026). Même clé que l'ajout à la main dans Suivis (« x: ») : c'est alors le même jeu.
  // Refusé si le nom évoque des mineurs ou si c'est celui d'un jeu écarté ; rien à ajouter si un jeu porte déjà ce nom
  function aLaMain(q, { exact, ecartes, refuses }, connus) {
    const t = q.trim().slice(0, 120), p = plat(t); if (t.length < 2 || exact || Dev.evoqueMineurs([], t) || (p ? refuses.some(r => plat(r) === p) : ecartes)) return null;
    if (connus.some(c => c && (p ? plat(c) === p : c.trim() === t))) return null;
    return { id: "x:" + (p || [...t].map(c => c.codePointAt(0).toString(16)).join("-")), t, img: null };   // titre sans lettre latine : ses caractères en code
  }
  const jeuxSteam = () => [...[...S.parId.values()].filter(estAdulte), ...[...S.avenir.values()].filter(estAdulte).map(g => ({ ...g, avenir: true }))].map(g => ({ ...g, texte: `${resume(g)} ${g.r || ""}` }));
  // Steam puis VNDB, dans `z` ; `encore` : la recherche est-elle toujours d'actualité
  async function chercherDans(q, z, encore, sauf = new Set()) {
    z.innerHTML = `<p class="meta">Recherche…</p>`;
    try {
      const r = await Dev.chercherVN(q); if (!encore()) return;
      const st = surSteam(q, jeuxSteam(), r.refuses), pris = new Set(st.l.map(j => plat(j.t))), l = [...st.l, ...r.l.filter(j => !pris.has(plat(j.t)))].filter(j => !sauf.has(cle(j.id))), n = r.ecartes + st.ecartes, main = aLaMain(q, { exact: r.exact, ecartes: n, refuses: [...r.refuses, ...st.refuses] }, [...[...st.l, ...r.l].map(j => j.t), ...[...jeux().values()].flatMap(j => [j.titre, j.autre])]); D.trouves = main ? [...l, main] : l;
      z.innerHTML = (l.length ? `<ul class="plain">${l.map(j => `<li><button class="trouveCapt" data-cact="prendre" data-v="${esc(j.id)}"><b>${esc(j.t)}</b><span class="meta">${esc([j.cr, j.d].filter(Boolean).join(", "))}</span></button></li>`).join("")}</ul>` : `<p class="empty">Aucun ${sauf.size ? "autre " : ""}jeu trouvé.</p>`) + (n ? `<p class="meta">${n} résultat${n > 1 ? "s" : ""} écarté${n > 1 ? "s" : ""} : évoque${n > 1 ? "nt" : ""} des personnages mineurs.</p>` : "") +
        (main ? `<p>${l.length ? "Ce n'est aucun de ceux-là ? " : ""}<button class="btn small" data-cact="prendre" data-v="${esc(main.id)}">＋ Ajouter « ${esc(main.t)} » à la main</button></p>` : "");
    } catch (e) { if (encore()) z.innerHTML = `<p class="empty">Recherche impossible : ${esc(e.message || e)}</p>`; }
  }
  function chercher() { const q = $("#captJNom").value.trim(); if (q.length >= 2) return chercherDans(q, $("#captJListe"), () => $("#captJNom").value.trim() === q); }
  // Le champ de l'onglet cherche aussi hors de ses jeux (Gaylor, 27/12/2026 : il y tapait un jeu à ajouter et ne trouvait rien)
  let minuteur = 0;
  function chercherAutres() {
    clearTimeout(minuteur); const q = D.q.trim(), z = $("#captAutres"); $("#captAutresL").innerHTML = ""; z.hidden = q.length < 3 || !D.m; if (z.hidden) return;
    minuteur = setTimeout(() => chercherDans(q, $("#captAutresL"), () => D.q.trim() === q, new Set(jeux().keys())), 500);
  }

  // ---------- visionneuse ----------
  function voir(id) {
    const c = D.etat[id]; if (!c) return $("#captDlg").close();
    const l = de(c.g), i = l.findIndex(x => x.id === id), img = $("#captImg"); D.vue = id;
    $("#captTitre").textContent = c.titre || titreDe(c.g); $("#captNb").textContent = `${i + 1} / ${l.length}`; $("#captTxt").value = c.t || "";
    $("#captAvant").disabled = $("#captApres").disabled = l.length < 2; $("#captTot").disabled = i <= 0; $("#captTard").disabled = i >= l.length - 1; const film = $("#captVid"), poser = u => { film.hidden = !c.vid; img.hidden = !!c.vid; if (c.vid) { if (film.src !== u) film.src = u; film.play().catch(() => {}); } else img.src = u; };
    film.loop = !c.une; $("#captRevoir").hidden = true; film.removeAttribute("src"); film.poster = urls.get(id + "_m") || ""; if (c.vid) { film.hidden = false; img.hidden = true; if (urls.has(id)) poser(urls.get(id)); } else poser(urls.get(id) || urls.get(id + "_m") || ""); img.alt = c.t || "";
    if (!$("#captDlg").open) $("#captDlg").showModal();
    image(id).then(u => { if (D.vue === id && !(c.vid && film.src === u)) poser(u); }).catch(e => { if (D.vue === id) toast("Image indisponible : " + (e.message || e)); });
  }
  function bouger(pas) { legende(); const l = de(D.etat[D.vue].g), i = l.findIndex(x => x.id === D.vue); voir(l[(i + pas + l.length) % l.length].id); }
  function ecrire(id, e) { D.etat = { ...D.etat }; if (e) D.etat[id] = e; else delete D.etat[id]; cacher(); rafraichir(); return D.m.ecrireEtats("captures", { [id]: e }).catch(x => toast("Non enregistré : " + (x.message || x))); }
  function placer(id, vers) {
    const l = de(D.etat[id].g), c = ranger(l, id, vers); if (!c.length) return; if (!D.m || !D.m.NU.user) return toast("Connexion en cours, réessaie dans un instant");
    const lot = Object.fromEntries(c.map(([i, o]) => [i, { ...D.etat[i], o, maj: Date.now() }])); D.etat = { ...D.etat, ...lot }; cacher(); rafraichir();
    D.m.ecrireEtats("captures", lot).catch(x => toast("Non enregistré : " + (x.message || x)));
  }
  function decaler(pas) { legende(); const id = D.vue; placer(id, de(D.etat[id].g).findIndex(x => x.id === id) + pas); voir(id); }
  // Vrai plein écran au clic sur l'image (demande de Gaylor, 27/12/2026) ; un autre clic ou Échap en sort. iPhone : pas de plein écran pour une image,
  // elle remplit alors toute la page. Le cadre entier passe en plein écran, avec les flèches : on peut continuer à tourner les images
  const vueC = () => $(".captVue"), plein = () => document.fullscreenElement === vueC() || vueC().classList.contains("plein");
  function pleinEcran(oui) {
    const v = vueC(); if (oui === plein()) return;
    if (oui) { const r = v.requestFullscreen && v.requestFullscreen({ navigationUI: "hide" }); if (r) r.catch(() => v.classList.add("plein")); else v.classList.add("plein"); }
    else { v.classList.remove("plein"); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
  }
  function legende() { const c = D.etat[D.vue], t = $("#captTxt").value.trim(); if (c && t !== (c.t || "")) ecrire(D.vue, { ...c, t, maj: Date.now() }); }
  function supprimer() {   // demandé d'abord : le bouton « Annuler » des messages est inaccessible derrière une fenêtre
    if (!D.m || !D.m.NU.user) return toast("Connexion en cours, réessaie dans un instant");
    if (!confirm("Supprimer cette capture pour de bon ?")) return;
    const id = D.vue, l = de(D.etat[id].g), i = l.findIndex(x => x.id === id), suite = l[i + 1] || l[i - 1]; D.vue = null;
    const p = D.etat[id].p; ecrire(id, null).then(() => D.m.effacerCapture(id, p)).catch(() => {}); Coffre.effacer(MINI + id); Copies.oublier(id);
    if (suite) voir(suite.id); else $("#captDlg").close();
  }

  function action(b) {
    const { cact: a, v } = b.dataset, g = (b.closest("[data-cg]") || { dataset: {} }).dataset.cg;
    if (a === "ajouter") return demander(g);
    if (a === "voir") return voir(v);
    if (a === "sans") return void (D.ouvert = !D.ouvert, setTimeout(rendre));
    if (a === "jeu") { if (!D.m) return toast("Connecte-toi pour enregistrer"); $("#captJNom").value = D.q; $("#captJListe").innerHTML = ""; $("#captJeu").showModal(); $("#captJNom").focus(); if (D.q) chercher(); return; }
    if (a === "prendre") {
      const j = D.trouves.find(j => j.id === v), deja = jeux().get(cle(v)); $("#captJeu").close(); D.q = $("#captCherche").value = ""; chercherAutres();
      if (!deja) ecrire("jeu:" + v, { jeu: 1, id: v, titre: j.t, img: j.img || null, n: null, maj: Date.now() }); rendre(); return demander(cle(v));
    }
    const p = D.etat["jeu:" + v];
    if (a === "noter" && !(jeux().get(v) || {}).perso) {   // même note que dans « En développement » ou Mes jeux, statut gardé
      const x = (Dev.D.xs || []).find(x => (x.j || x.id) === v), j = jeux().get(v); if (!j) return;
      return x ? Dev.noter(x) : demanderNote(v, false, { titre: j.titre, note: j.n, ok: n => noterSteam(v, n) });
    }
    if (a === "noter" && S.parId.has(v)) return demanderNote(v);   // jeu Steam sorti : une seule note, celle de Mes jeux
    if (a === "noter") return demanderNote(v, false, { titre: p.titre, note: p.n, ok: n => { ecrire("jeu:" + v, { ...p, n, maj: Date.now() }); toast(`${p.titre} noté ${n}/10`); } });
    if (a === "retirer") { if (de(v).length) return toast("Supprime d'abord ses captures"); ecrire("jeu:" + v, null); return toast(`${p.titre} retiré`, () => ecrire("jeu:" + v, p)); }
    if (a === "fiche" && p && /^s\d+$/.test(v)) return S.parId.has(v) ? ficheJeu(v) : window.open(`https://store.steampowered.com/app/${v.slice(1)}/`, "_blank", "noopener");
    if (a === "fiche" && p && !(Dev.D.xs || []).some(x => x.id === v && joue(x))) return window.open(`https://vndb.org/${encodeURIComponent(v.slice(2))}`, "_blank", "noopener");
    if (a === "fiche") { const x = (Dev.D.xs || []).find(x => x.id === v && !x.j); return x ? Dev.fiche(x) : ficheJeu(v); }
  }
  function cacher() { return Coffre.ecrire(CACHE, { etat: D.etat }); }
  function ouvrir(m) {
    if (D.suivi) return; D.m = m;
    D.suivi = m.suivreMedia("captures", (quoi, v) => {
      if (quoi === "erreur") return toast("Captures : " + v);
      if (quoi !== "etat") return; D.etat = (v && v.series) || {}; D.pret = true; cacher(); rafraichir(); Copies.programmer();
    });
  }
  function fermer() {
    if (D.suivi) D.suivi(); for (const id of Object.keys(D.etat)) Coffre.effacer(MINI + id); for (const u of urls.values()) URL.revokeObjectURL(u);
    urls.clear(); Coffre.effacer(CACHE); Copies.vider(true); Object.assign(D, { suivi: null, m: null, etat: {}, pret: false }); rendre();
  }
  function init() {
    Clip.init(); Copies.init({ etat: () => D.etat, connecte: () => !!(D.m && D.suivi && D.m.NU.user), telecharger: id => D.m.lireCapture(id, (D.etat[id] || {}).p) });
    Coffre.lire(CACHE).then(c => { if (c && !D.suivi) { D.etat = c.etat; D.pret = true; rafraichir(); } });
    document.addEventListener("click", e => { const b = e.target.closest("[data-cact]"); if (b) action(b); });
    $("#captCherche").addEventListener("input", e => { D.q = e.target.value; rendre(); chercherAutres(); });
    $("#captJeu form").addEventListener("submit", e => { if (e.submitter && e.submitter.value === "cancel") return; e.preventDefault(); chercher(); });
    $("#captFichier").addEventListener("change", e => { D.choix = 0; const f = [...e.target.files]; if ($("#captAjout").open) $("#captAjout").close(); if (f.length) ajouter(D.cible, f); });
    $("#captFichier").addEventListener("cancel", () => { D.choix = 0; });
    $("#captChoisir").addEventListener("click", choisir);
    // Coller une image : dans la fenêtre d'ajout, ou dans la fiche d'un jeu
    document.addEventListener("paste", e => {
      const f = [...(e.clipboardData || {}).files || []].filter(x => /^image\//.test(x.type) || film(x)), z = $("#ficheDlg").open && $("#ficheCorps [data-cg]"), g = $("#captAjout").open ? D.cible : z && z.dataset.cg;
      if (!f.length || !g) return; e.preventDefault(); if ($("#captAjout").open) $("#captAjout").close(); ajouter(g, f);
    });
    // Glisser des images sur un jeu ou dans la fenêtre d'ajout
    const zone = e => (e.dataTransfer && [...e.dataTransfer.types].includes("Files") ? e.target.closest("[data-cg], #captAjout") : null);
    document.addEventListener("dragover", e => { if (zone(e)) e.preventDefault(); });
    document.addEventListener("drop", e => { const z = zone(e); if (!z) return; e.preventDefault(); const g = z.dataset.cg || D.cible; if ($("#captAjout").open) $("#captAjout").close(); ajouter(g, e.dataTransfer.files); });
    // Changer l'ordre à la souris : glisser une image sur une autre du même jeu (téléphone : boutons « Place » de la vue en grand)
    let pris = null; const sur = e => { const c = pris && e.target.closest(".capt[data-v]"); return c && c.closest("[data-cg]") === pris.closest("[data-cg]") ? c : null; }, propre = () => { for (const c of document.querySelectorAll(".capt.avant, .capt.apres")) c.classList.remove("avant", "apres"); };
    const apres = (c, e) => { const r = c.getBoundingClientRect(); return e.clientX > r.left + r.width / 2; };
    document.addEventListener("dragstart", e => { pris = e.target.closest && e.target.closest(".capt[data-v]"); if (pris) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", ""); } });
    document.addEventListener("dragover", e => { const c = sur(e); if (!pris) return; propre(); if (c) { e.preventDefault(); if (c !== pris) c.classList.add(apres(c, e) ? "apres" : "avant"); } });
    document.addEventListener("dragend", () => { pris = null; propre(); });
    document.addEventListener("drop", e => {
      const c = sur(e); if (!c) return; e.preventDefault(); const id = pris.dataset.v, but = c.dataset.v, l = de(D.etat[id].g).filter(x => x.id !== id), i = l.findIndex(x => x.id === but), suite = apres(c, e); pris = null; propre();
      if (but !== id) placer(id, i + (suite ? 1 : 0));
    });
    $("#captTot").addEventListener("click", () => decaler(-1)); $("#captTard").addEventListener("click", () => decaler(1));
    $("#captAvant").addEventListener("click", () => bouger(-1)); $("#captApres").addEventListener("click", () => bouger(1)); $("#captOter").addEventListener("click", supprimer);
    $("#captDlg").addEventListener("keydown", e => { if (e.target.id !== "captTxt" && /^Arrow(Left|Right)$/.test(e.key) && de(D.etat[D.vue].g).length > 1) bouger(e.key === "ArrowLeft" ? -1 : 1); });
    $("#captTxt").addEventListener("change", legende);
    $("#captDlg").addEventListener("close", () => { if (D.vue) legende(); D.vue = null; $("#captImg").removeAttribute("src"); $("#captVid").pause(); $("#captVid").removeAttribute("src"); pleinEcran(false); });
    $("#captCadre").addEventListener("click", () => pleinEcran(!plein()));
    $("#captDlg").addEventListener("cancel", e => { if (plein()) { e.preventDefault(); pleinEcran(false); } });   // Échap : sort du plein écran avant de fermer
    $("#captVid").addEventListener("ended", () => { $("#captRevoir").hidden = false; }); $("#captVid").addEventListener("play", () => { $("#captRevoir").hidden = true; });   // animation sans boucle
    $("#captRevoir").addEventListener("click", e => { e.stopPropagation(); $("#captVid").currentTime = 0; $("#captVid").play().catch(() => {}); });
    $("#captVid").addEventListener("error", () => { if (D.vue && $("#captVid").getAttribute("src")) toast("Cet appareil ne lit pas cette animation"); });
    let x0 = null; $("#captCadre").addEventListener("touchstart", e => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
    $("#captCadre").addEventListener("touchend", e => { const d = x0 == null ? 0 : e.changedTouches[0].clientX - x0; if (Math.abs(d) > 50 && de(D.etat[D.vue].g).length > 1) bouger(d > 0 ? -1 : 1); }, { passive: true });
    rendre();
  }
  return { init, ouvrir, fermer, rendre, bande, peupler, occupe, ajoutes, canon, parJeu, trier, ranger, anime, place, joue, surSteam, aLaMain, D };
})();
if (typeof module !== "undefined") module.exports = Captures;
