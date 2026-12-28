// Assistant d'animation (demande de Gaylor, 27/12/2026) : d'une vidéo à une animation courte pour ses captures, en boucle sans couture ou jouée une fois.
// La vidéo est lue par mediabunny.js (bibliothèque libre, MPL 2.0, copiée ici, chargée seulement à l'ouverture) ; WebM écrit par GifVideo. Rien ne quitte l'appareil avant l'ajout.
// Jamais de GIF au milieu : 256 couleurs et bien plus lourd, alors que Dig garde de toute façon une vidéo WebM.
const Clip = (() => {
  const MAX_S = 15, POIDS = 20e6, L = 32, H = 18, PX = L * H * 3, REG = "pioche.clip";
  const QUALITES = { legere: { cote: 1280, ips: 30, q: 40 }, equilibree: { cote: 1920, ips: 60, q: 33 }, maximale: { cote: 2560, ips: 60, q: 24 } };

  const borne = (x, a, b) => Math.max(a, Math.min(b, x));

  // ---------- calcul des boucles (pur, testé) ----------
  // sig : une miniature 32 × 18 (rouge, vert, bleu) par image
  const ecart = (a, b) => { let s = 0; for (let k = 0; k < PX; k++) { const d = a[k] - b[k]; s += d * d; } return Math.sqrt(s / PX); };
  // Vitesse habituelle de l'image, sans les 5 % de plus gros sauts (changements de plan)
  function mouvement(sig) { const m = []; for (let k = 0; k + 1 < sig.length; k++) m.push(ecart(sig[k], sig[k + 1])); const t = [...m].sort((a, b) => a - b).slice(0, Math.max(1, Math.ceil(m.length * 0.95))); return { m, moyen: t.reduce((s, x) => s + x, 0) / t.length || 0 }; }
  // Boucle = images i à j - 1 ; elle est invisible si l'image j ressemble à l'image i, et ses voisines aussi (même mouvement, pas seulement même pose).
  // Le raccord se mesure en « pas » : 1 = pas plus visible que le passage d'une image à la suivante
  function boucles(sig, ips, { avant = 0, min = 1, libre = 0, force = false } = {}) {
    const n = sig.length, court = Math.max(4, Math.round(min * ips)); if (n - avant <= court) return [];
    const { m, moyen } = mouvement(sig), cumul = [0]; for (const x of m) cumul.push(cumul[cumul.length - 1] + Math.min(x, moyen * 5));
    const d = new Float32Array(n * n); for (let i = 0; i < n; i++) for (let j = i + court - 4 > i ? i + court - 4 : i + 1; j < n; j++) d[i * n + j] = ecart(sig[i], sig[j]);
    const out = [], utile = n - avant;
    // Aucun bon raccord : de toute façon un fondu, donc autant garder un passage long. Un fondu a besoin d'images avant le début : `libre` = premier départ possible
    for (let i = avant; i + court < n; i++) for (let j = i + court; j < n; j++) {
      let s = 0, p = 0; for (let k = -2; k <= 2; k++) if (i + k >= 0 && j + k < n) { const w = 3 - Math.abs(k); s += w * d[(i + k) * n + j + k]; p += w; }
      const pas = s / p / (moyen + 0.6); if (i < libre && (force || pas > 2.6)) continue; const vie = (cumul[j] - cumul[i]) / (j - i) / (moyen || 1);   // vie : une image figée boucle parfaitement, mais n'intéresse personne
      out.push({ i, j, pas, c: (pas <= 2.6 ? pas + 0.5 * (1 - (j - i) / utile) : 2.6 + 0.3 * Math.log(pas / 2.6) + 1.5 * (1 - (j - i) / utile)) + 3 * Math.max(0, 0.5 - vie) });
    }
    out.sort((a, b) => a.c - b.c); const choix = [];
    for (const b of out) { if (choix.length && b.c > choix[0].c + 4) break; if (choix.every(x => Math.abs((x.j - x.i) / (b.j - b.i) - 1) > 0.12)) choix.push(b); if (choix.length === 3) break; }
    return choix;
  }
  // Aller-retour : partir et finir là où l'image bouge le moins, le demi-tour se voit moins
  function demiTours(sig, ips, avant = 0) {
    const { m } = mouvement(sig), n = sig.length, z = Math.max(1, Math.round(ips * 0.6)); if (n - avant < 4) return { i: avant, j: n };
    const calme = (a, b) => { let k = a; for (let x = a; x < b; x++) if (m[x] < m[k]) k = x; return k; };
    const i = calme(avant, Math.min(avant + z, m.length - 1)), j = calme(Math.max(i + 2, m.length - z), m.length) + 2; return { i, j: Math.min(n, j) };
  }
  const juger = pas => pas <= 1.3 ? "invisible" : pas <= 2.6 ? "discret" : "fondu";
  // Images à écrire : { t, b, a } en numéro d'image source ; b = image mêlée à t avec l'opacité a (fondu vers ce qui précède le début de la boucle)
  function plan(mode, debut, fin, fondu = 0) {
    const out = [], n = fin - debut, f = Math.min(fondu, Math.floor(n / 2), debut);
    for (let k = 0; k < n; k++) { const r = k - (n - f); out.push(r >= 0 ? { t: debut + k, b: debut + k - n, a: (r + 1) / (f + 1) } : { t: debut + k }); }
    if (mode === "retour") for (let k = n - 2; k > 0; k--) out.push({ t: debut + k });
    return out;
  }

  // Cadence réelle d'un passage, d'après l'heure de chaque image : un enregistreur à cadence variable saute les images identiques,
  // la moyenne serait trop basse et l'animation saccadée. On prend l'écart court habituel, ramené à une cadence courante si elle varie
  function cadence(heures) {
    const h = [...heures].sort((a, b) => a - b), d = []; for (let k = 1; k < h.length; k++) if (h[k] - h[k - 1] > 0.002) d.push(h[k] - h[k - 1]); if (d.length < 3) return null;
    const moy = d.length / d.reduce((s, x) => s + x, 0); d.sort((a, b) => a - b); const q = p => d[Math.min(d.length - 1, Math.floor(p * d.length))];
    if (q(0.95) - q(0.05) < 0.0025 && 1 / q(0.5) < moy * 1.03) return [24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60, 120000 / 1001, 120, 144].find(x => Math.abs(x / moy - 1) < 0.0005) || moy;   // cadence fixe
    const v = 1 / q(0.25), c = [24, 25, 30, 48, 50, 60, 72, 90, 100, 120, 144, 165, 240].reduce((a, b) => Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a); return Math.abs(c / v - 1) < 0.12 ? c : v;
  }
  // Réglage qui ramène un poids estimé à `but`, par étapes : qualité (46), taille (1280 px), qualité encore (54), puis taille. pente = part de moitié gagnée par cran de qualité
  function alleger({ q, cote }, poids, but, pente = 0.11) {
    let trop = Math.log2(poids / but);
    for (const [qm, cm] of [[46, 1280], [54, 320]]) {
      if (trop > 0 && q < qm) { const n = Math.min(Math.ceil(trop / pente), qm - q); q += n; trop -= n * pente; }
      if (trop > 0 && cote > cm) { const c = Math.max(cm, Math.floor(cote * 2 ** (-trop / 1.5))); trop -= 1.5 * Math.log2(cote / c); cote = c; }
    }
    return { q, cote };
  }
  // Recadrage, en pixels de la vidéo : déplace (« m ») ou tire un bord (n, s, o, e et coins) ; r = proportions imposées, ou 0
  function tirer(c, prise, dx, dy, L0, H0, r = 0) {
    const min = Math.min(64, L0, H0); if (prise === "m") return { ...c, x: borne(c.x + dx, 0, L0 - c.l), y: borne(c.y + dy, 0, H0 - c.h) };
    let g = c.x, d = c.x + c.l, t = c.y, b = c.y + c.h;
    if (prise.includes("o")) g = borne(g + dx, 0, d - min); if (prise.includes("e")) d = borne(d + dx, g + min, L0); if (prise.includes("n")) t = borne(t + dy, 0, b - min); if (prise.includes("s")) b = borne(b + dy, t + min, H0);
    if (r) {   // le coin opposé reste en place
      const o = prise.includes("o"), n = prise.includes("n"), lm = o ? d : L0 - g, hm = n ? b : H0 - t; let l = /^[ns]$/.test(prise) ? (b - t) * r : d - g; l = Math.min(Math.max(l, min, min * r), lm, hm * r); const h = l / r;
      if (o) g = d - l; else d = g + l; if (n) t = b - h; else b = t + h;
    }
    return { x: g, y: t, l: d - g, h: b - t };
  }
  const proportion = (c, r, L0, H0) => { const l = Math.min(c.l, c.h * r), h = l / r; return { x: borne(c.x + (c.l - l) / 2, 0, L0 - l), y: borne(c.y + (c.h - h) / 2, 0, H0 - h), l, h }; };

  // ---------- lecture de la vidéo ----------
  let mb = null; const lib = async () => mb || (mb = await import("./mediabunny.js?v=1.66.8b"));
  async function ouvrirVideo(f) {
    const M = await lib(), e = new M.Input({ source: new M.BlobSource(f), formats: [M.MP4, M.QTFF, M.MATROSKA, M.WEBM, M.MPEG_TS] });
    const p = await e.getPrimaryVideoTrack().catch(() => null); if (!p) throw new Error("vidéo non reconnue");
    if (!(await p.canDecode())) throw new Error("cet appareil ne sait pas lire ce format de vidéo");
    const t0 = Math.max(0, await p.getFirstTimestamp()), fin = await p.computeDuration(), conf = await p.getDecoderConfig(), s = await p.computePacketStats(150), ips = Math.min(240, Math.max(5, s.averagePacketRate || 30));
    // Processeur d'abord sur PC (28/12/2026) : chez Gaylor, la carte graphique décrochait sur certaines vidéos, aperçu noir et préparation figée. L'autre méthode sert de secours
    const processeur = await VideoDecoder.isConfigSupported({ ...conf, hardwareAcceleration: "prefer-software" }).then(r => r.supported, () => false), modes = !processeur ? ["no-preference"] : matchMedia("(pointer:coarse)").matches ? ["no-preference", "prefer-software"] : ["prefer-software", "no-preference"];
    const v = { M, e, p, t0, duree: fin - t0, ips, l: await p.getDisplayWidth(), h: await p.getDisplayHeight(), film: null, modes: [], paquets: new M.EncodedPacketSink(p), cadre: null, phase: 0 }; v.modes = modes; changerMode(v); return v;
  }
  function changerMode(v) { if (!v.modes.length) return false; v.mode = v.modes.shift(); v.film = new v.M.VideoSampleSink(v.p, { hardwareAcceleration: v.mode }); return true; }
  // Un décodeur qui a décroché ne répond plus et ne signale rien : au-delà de ce délai, on le considère perdu
  const BLOQUE = "lecture bloquée", presse = (p, ms = E.patience) => { let t; return Promise.race([p, new Promise((_, non) => { t = setTimeout(() => non(new Error(BLOQUE)), ms); })]).finally(() => clearTimeout(t)); };
  async function* flux(v, heures) { const g = v.film.samplesAtTimestamps(heures); let vides = 0; try { for (;;) { const r = await presse(g.next()); if (r.done) return; if (!r.value && ++vides > 3) throw new Error("images manquantes"); yield r.value; } } finally { await presse(g.return(), 1500).catch(() => {}); } }
  const toile = (l, h) => { const t = new OffscreenCanvas(l, h), x = t.getContext("2d", { alpha: false, willReadFrequently: true }); x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high"; return [t, x]; };   // en mémoire centrale, pas sur la carte graphique
  // Image n° k d'une cadence : visée en son milieu, pour ne jamais tomber sur la voisine
  const temps = (v, ips, k) => v.t0 + v.phase + (k + 0.5) / ips;
  const zone = v => v.cadre || { x: 0, y: 0, l: v.l, h: v.h };
  const peindre = (s, x, v, l, h) => { const c = zone(v); s.draw(x, c.x, c.y, c.l, c.h, 0, 0, l, h); };
  async function lireCadence(v, d, f) {
    const h = [], o = { metadataOnly: true }; let p = await v.paquets.getPacket(v.t0 + d, o) || await v.paquets.getFirstPacket(o);
    while (p && h.length < 4000 && p.timestamp < v.t0 + f + 0.2) { if (p.timestamp >= v.t0 + d - 0.2) h.push(p.timestamp); p = await v.paquets.getNextPacket(p, o); }
    const c = cadence(h); if (!c) return; v.ips = borne(c, 5, 240);
    let s = 0, m = 0; for (const x of h) { const a = (x - v.t0) * v.ips * 2 * Math.PI; s += Math.sin(a); m += Math.cos(a); } v.phase = Math.atan2(s, m) / (2 * Math.PI) / v.ips;   // la grille suit l'heure des images du passage
  }
  const garde = j => { if (j.stop) throw new Error("stop"); };

  // Écrit l'animation. `images` vient de plan(), à la cadence ips
  async function ecrire(v, images, ips, { cote, q }, j, avance, plus = {}) {
    const c = zone(v), r = Math.min(1, cote / Math.max(c.l, c.h)), pair = x => Math.max(2, Math.round(x * r / 2) * 2), l = pair(c.l), h = pair(c.h), [t, x] = toile(l, h);
    const poser = (s, a) => { x.globalAlpha = a; peindre(s, x, v, l, h); x.globalAlpha = 1; };
    const sens = images.findIndex((im, k) => k && im.t < images[k - 1].t), aller = sens < 0 ? images : images.slice(0, sens), retour = sens < 0 ? [] : images.slice(sens);
    async function* suite() {
      const a = flux(v, aller.map(im => temps(v, ips, im.t))), mel = aller.filter(im => im.b != null), b = flux(v, mel.map(im => temps(v, ips, im.b)));
      try {
        for (const im of aller) {
          const s = (await a.next()).value; if (s) { poser(s, 1); s.close(); }
          if (im.b != null) { const y = (await b.next()).value; if (y) { poser(y, im.a); y.close(); } }
          yield t;
        }
      } finally { await a.return(); await b.return(); }
      for (let k = 0; k < retour.length; k += 12) {   // à l'envers : par petits paquets lus à l'endroit
        const lot = retour.slice(k, k + 12).reverse(), pile = [];
        try { for await (const s of flux(v, lot.map(im => temps(v, ips, im.t)))) if (s) pile.push(s); while (pile.length) { const s = pile.pop(); poser(s, 1); s.close(); yield t; } } finally { for (const s of pile) s.close(); }
      }
    }
    return { o: await GifVideo.coder(suite(), { l, h, ips, n: images.length, q, garde: () => garde(j), avance, ...plus }), l, h };
  }
  // Poids prévu, d'après trois extraits de 10 images
  async function estimer(v, images, ips, regl, j) {
    const n = images.length, sens = images.findIndex((im, k) => k && im.t < images[k - 1].t), m = sens < 0 ? n : sens, lot = [0.1, 0.45, 0.8].flatMap(p => images.slice(Math.floor(p * m), Math.floor(p * m) + 10)); let c = 0, nc = 0, s = 0, ns = 0;
    await ecrire(v, lot, ips, regl, j, () => {}, { cles: new Set([0, 10, 20]), pese: (o, cle) => { if (cle) { c += o; nc++; } else { s += o; ns++; } } });
    return c / (nc || 1) * Math.ceil(n / 300) + s / (ns || 1) * n;
  }

  // ---------- fenêtre ----------
  const $c = i => document.getElementById(i), E = { v: null, patience: 25000 };
  const reglages = () => { let r = {}; try { r = JSON.parse(localStorage.getItem(REG)) || {}; } catch {} return { boucle: r.boucle !== false, raccord: "auto", qualite: QUALITES[r.qualite] ? r.qualite : "equilibree" }; };
  const retenir = () => { try { localStorage.setItem(REG, JSON.stringify({ boucle: E.r.boucle, qualite: E.r.qualite })); } catch {} };
  const sec = (s, d = 1) => { const m = Math.floor(s / 60), r = (s - m * 60).toFixed(d).replace(".", ","); return m ? `${m}:${r.padStart(d ? 3 + d : 2, "0")}` : `${r} s`; };
  const dire = t => { $c("clipEtat").textContent = t; };

  function montrer(vue) {   // « video » : l'original ; « resultat » : l'animation
    E.vue = vue; for (const b of document.querySelectorAll("#clipVues button")) { b.classList.toggle("on", b.dataset.vue === vue); b.setAttribute("aria-pressed", b.dataset.vue === vue); }
    const src = $c("clipSrc"), fini = $c("clipFini"), vite = $c("clipVite"), pret = vue === "resultat" && E.sortie;
    src.hidden = vue !== "video"; fini.hidden = !pret; vite.hidden = vue !== "resultat" || !!pret; $c("clipLecture").hidden = vue !== "video";
    if (vue !== "video") src.pause();
    if (pret) { if (fini.src !== E.sortie.url) fini.src = E.sortie.url; fini.loop = E.r.boucle; fini.currentTime = 0; fini.play().catch(() => {}); } else fini.pause();
    if (!vite.hidden) jouer(); cadreAffiche();
  }
  // Aperçu immédiat avec les petites images de l'analyse, en attendant la vraie animation
  function jouer() {
    cancelAnimationFrame(E.raf); const t = $c("clipVite"), x = t.getContext("2d", { willReadFrequently: true }); let d0 = null, avant = -1;
    const pas = h => {
      if (t.hidden || !E.v) return; E.raf = requestAnimationFrame(pas); if (!E.petit || !E.apercu || !E.apercu.length) return; d0 ??= h;
      let k = Math.floor((h - d0) / 1000 * E.ipsA); k = E.r.boucle ? k % E.apercu.length : Math.min(k, E.apercu.length - 1); if (k === avant) return; avant = k;
      const im = E.apercu[k], a = E.petit[im.t - E.k0], b = im.b != null && E.petit[im.b - E.k0]; if (!a) return;
      if (t.width !== a.width || t.height !== a.height) { t.width = a.width; t.height = a.height; } x.globalAlpha = 1; x.drawImage(a, 0, 0); if (b) { x.globalAlpha = im.a; x.drawImage(b, 0, 0); }
    }; E.raf = requestAnimationFrame(pas);
  }

  // Recadrage : le rectangle est posé sur la vidéo telle qu'elle est affichée (bandes noires comprises dans la scène)
  function affichage() { const s = $c("clipScene"), L1 = s.clientWidth, H1 = s.clientHeight, k = Math.min(L1 / E.v.l, H1 / E.v.h); return { k, x: (L1 - E.v.l * k) / 2, y: (H1 - E.v.h * k) / 2 }; }
  function cadreAffiche() {
    const z = $c("clipCadre"), v = E.v, c = v && (E.essai || v.cadre); z.hidden = !c || E.vue !== "video"; if (z.hidden) return;
    const a = affichage(); Object.assign(z.style, { left: `${a.x + c.x * a.k}px`, top: `${a.y + c.y * a.k}px`, width: `${c.l * a.k}px`, height: `${c.h * a.k}px` }); z.classList.toggle("actif", !!E.essai); z.tabIndex = E.essai ? 0 : -1;
    $c("clipDim").textContent = `${Math.round(c.l)} × ${Math.round(c.h)}`;
  }
  const rapport = () => { const r = $c("clipRapport").value; return r ? r.split(":").reduce((a, b) => a / b) : 0; };
  function recadrer() {   // tout s'arrête pendant le réglage : rien n'est préparé pour rien
    const v = E.v; clearTimeout(E.attente); oublier(); $c("clipSrc").pause(); const m = 0.1; E.essai = v.cadre ? { ...v.cadre } : { x: v.l * m, y: v.h * m, l: v.l * (1 - 2 * m), h: v.h * (1 - 2 * m) }; if (rapport()) E.essai = proportion(E.essai, rapport(), v.l, v.h);
    if ($c("clipSrc").currentTime < E.debut || $c("clipSrc").currentTime > E.fin) placer(E.debut); $c("clipReg").hidden = $c("clipChoix").hidden = true; $c("clipCadreReg").hidden = false; $c("clipRecadrer").hidden = true; montrer("video"); $c("clipCadre").focus();
    dire("Déplace le cadre ou tire ses bords, puis valide. La boucle sera cherchée dans cette zone seulement.");
  }
  function finirCadre(quoi) {
    const v = E.v, c = E.essai; if (!c) return; if (quoi === "ok") v.cadre = { x: Math.round(c.x), y: Math.round(c.y), l: Math.min(v.l - Math.round(c.x), Math.round(c.l)), h: Math.min(v.h - Math.round(c.y), Math.round(c.h)) }; else v.cadre = null;
    fermerCadre(); cadreAffiche(); analyser();
  }
  function fermerCadre() { E.essai = null; $c("clipCadreReg").hidden = true; $c("clipRecadrer").hidden = false; $c("clipRecadrer").textContent = E.v && E.v.cadre ? "Modifier le cadre" : "Recadrer"; $c("clipReg").hidden = $c("clipChoix").hidden = false; }

  // Frise : 30 s au plus autour du passage choisi
  function cadrer() {
    const larg = Math.min(E.v.duree, 30); if (E.f0 != null && E.debut >= E.f0 && E.fin <= E.f0 + larg) return poignees();
    E.f0 = borne((E.debut + E.fin) / 2 - larg / 2, 0, E.v.duree - larg); E.fl = larg; poignees(); frise();
  }
  async function frise() {
    const n = ++E.nf, t = $c("clipFrise"), x = t.getContext("2d", { willReadFrequently: true }), nb = 12, l = t.width / nb; x.clearRect(0, 0, t.width, t.height);
    try {
      let k = 0; for await (const s of flux(E.v, Array.from({ length: nb }, (_, i) => E.v.t0 + E.f0 + (i + 0.5) / nb * E.fl))) {
        if (n !== E.nf) { if (s) s.close(); return; }
        if (s) { const e = Math.max(l / E.v.l, t.height / E.v.h), w = l / e, h = t.height / e; s.draw(x, (E.v.l - w) / 2, (E.v.h - h) / 2, w, h, k * l, 0, l, t.height); s.close(); } k++;
      }
    } catch (e) { if (n === E.nf) console.warn("Frise", e); }
  }
  function poignees() {
    const p = s => `${borne((s - E.f0) / E.fl, 0, 1) * 100}%`, z = $c("clipZone"); z.style.left = p(E.debut); z.style.right = `calc(100% - ${p(E.fin)})`;
    for (const [i, s] of [["clipD", E.debut], ["clipF", E.fin]]) { const b = $c(i); b.style.left = p(s); b.setAttribute("aria-valuenow", s.toFixed(2)); b.setAttribute("aria-valuemin", 0); b.setAttribute("aria-valuemax", E.v.duree.toFixed(2)); b.setAttribute("aria-valuetext", sec(s)); }
    $c("clipDuree").textContent = `Passage choisi : ${sec(E.debut)} à ${sec(E.fin)}, soit ${sec(E.fin - E.debut)}`; tete();
  }
  function tete() { const s = $c("clipSrc").currentTime || 0, b = $c("clipTete"); if (!E.v) return; b.style.left = `${borne((s - E.f0) / E.fl, 0, 1) * 100}%`; b.hidden = s < E.f0 || s > E.f0 + E.fl; const c = $c("clipCurseur"); if (document.activeElement !== c || !c.matches(":active")) c.value = s; $c("clipTemps").textContent = `${sec(s)} / ${sec(E.v.duree)}`; }
  function passage(d, f, bout) {   // bout : celui qu'on déplace ; l'autre suit s'il le faut
    const min = Math.min(0.5, E.v.duree); d = borne(d, 0, E.v.duree - min); f = borne(f, min, E.v.duree);
    if (bout === "d") { if (f - d < min) f = Math.min(E.v.duree, d + min); if (f - d > MAX_S) f = d + MAX_S; } else { if (f - d < min) d = Math.max(0, f - min); if (f - d > MAX_S) d = f - MAX_S; }
    E.debut = d; E.fin = f; poignees(); oublier(); clearTimeout(E.attente); if (!E.essai) E.attente = setTimeout(analyser, 600);
  }
  const placer = s => { $c("clipSrc").currentTime = s; tete(); };

  function oublier() {   // le réglage a changé : ce qui se préparait ne vaut plus
    if (E.jeton) E.jeton.stop = true; E.jeton = null; if (E.sortie) { $c("clipFini").pause(); $c("clipFini").removeAttribute("src"); URL.revokeObjectURL(E.sortie.url); E.sortie = null; } $c("clipOk").disabled = true; $c("clipPoids").textContent = "";
  }
  const jeter = () => { for (const b of E.petit || []) b.close(); E.petit = null; E.apercu = null; };

  async function analyser() {
    const v = E.v; if (!v || E.essai) return; oublier(); clearTimeout(E.attente); const j = E.jeton = { stop: false }; $c("clipChoix").innerHTML = "";
    dire("Lecture du passage…");
    try {
      await lireCadence(v, E.debut, E.fin); garde(j);
      const div = Math.max(1, Math.ceil(v.ips / 31)), ips = v.ips / div, d = Math.max(0, Math.round(E.debut * ips)), f = Math.min(Math.floor(v.duree * ips), Math.round(E.fin * ips)), k0 = Math.max(0, d - Math.round(ips * 0.5)), n = f - k0;
      const cote = matchMedia("(pointer:coarse)").matches ? 360 : 560, c0 = zone(v), r = Math.min(1, cote / Math.max(c0.l, c0.h)), l = Math.max(2, Math.round(c0.l * r)), h = Math.max(2, Math.round(c0.h * r));
      const [t, x] = toile(l, h), [, y] = toile(L, H), sig = [], petit = [];
      try {
        for await (const s of flux(v, Array.from({ length: n }, (_, k) => temps(v, ips, k0 + k)))) {
          if (s) { peindre(s, x, v, l, h); s.close(); } garde(j);
          y.drawImage(t, 0, 0, L, H); const o = y.getImageData(0, 0, L, H).data, c = new Uint8Array(PX); for (let a = 0, b = 0; a < o.length; a += 4) { c[b++] = o[a]; c[b++] = o[a + 1]; c[b++] = o[a + 2]; } sig.push(c);
          petit.push(await createImageBitmap(t)); if (sig.length % 15 === 0) dire(`Lecture du passage… ${Math.round(sig.length / n * 100)} %`);
        }
        garde(j);
      } catch (e) { for (const b of petit) b.close(); throw e; }
      jeter(); Object.assign(E, { petit, sig, ipsA: ips, div, k0, d, f, choix: 0 }); chercher();
    } catch (e) { if (!j.stop) { console.warn(e); if (secourir(v)) return analyser(); dire("Lecture impossible : " + (e.message || e)); } }
  }
  function secourir(v) { if (E.v !== v || !changerMode(v)) return false; $c("clipPoids").textContent = "Lecture bloquée, je reprends autrement…"; frise(); return true; }
  function chercher() {
    if (!E.petit) return; const { sig, ipsA, d, f, k0 } = E; E.boucles = E.r.boucle && /auto|fondu/.test(E.r.raccord) ? boucles(sig, ipsA, { avant: d - k0, min: Math.min(1, (f - d) / ipsA * 0.6), libre: Math.ceil(ipsA * 0.5) - k0, force: E.r.raccord === "fondu" }) : []; E.choix = 0; choisir();
  }
  function choisir() {
    if (!E.petit) return; const { ipsA, d, f, k0, r } = E, b = E.boucles[E.choix]; let i = d, j = f, fondu = 0, mode = "", mot = "";
    if (!r.boucle) mot = "Jouée une seule fois, puis arrêtée sur la dernière image.";
    else if (r.raccord === "retour") { const x = demiTours(E.sig, ipsA, d - k0); i = x.i + k0; j = x.j + k0; mode = "retour"; mot = "À l'endroit puis à l'envers : jamais de saut, idéal pour un mouvement qui ne revient pas de lui-même."; }
    else if (r.raccord === "exacte") mot = "Ton passage exact, sans retouche du raccord.";
    else if (b) {
      i = b.i + k0; j = b.j + k0; const q = juger(b.pas); fondu = r.raccord === "fondu" ? 0.5 : { invisible: 0, discret: 0.2, fondu: 0.5 }[q];
      if (fondu && i < fondu * ipsA) { const s = Math.min(Math.ceil(fondu * ipsA) - i, f - j); if (s > 0) { i += s; j += s; } fondu = Math.min(fondu, i / ipsA); }   // le fondu a besoin d'images avant le début
      mot = q === "invisible" && !fondu ? "Boucle naturelle trouvée : le raccord ne se voit pas." : q === "fondu" ? "L'image ne revient pas d'elle-même à son point de départ : le raccord est caché par un fondu. « Aller-retour », ou un passage plus long, peut donner mieux." : `Bonne boucle trouvée, adoucie par un fondu de ${sec(fondu)}.`;
    } else { mot = "Passage trop court pour y chercher une boucle : allonge-le."; }
    E.fait = { mode, i, j, fondu, mot }; E.apercu = plan(mode, i, j, Math.round(fondu * ipsA));
    $c("clipChoix").innerHTML = E.boucles.length > 1 ? `<span class="meta">Boucles trouvées</span>` + E.boucles.map((x, k) => `<button type="button" class="chip${k === E.choix ? " on" : ""}" aria-pressed="${k === E.choix}" data-k="${k}">${sec((x.j - x.i) / ipsA)}, ${{ invisible: "invisible", discret: "discrète", fondu: "avec fondu" }[juger(x.pas)]}</button>`).join("") : "";
    dire(mot); preparer();
  }
  // Prépare tout de suite la vraie animation : l'aperçu et le poids affichés sont ceux qui seront enregistrés
  async function preparer() {
    oublier(); if (!E.fait || E.ajoute) return; montrer("resultat"); const v = E.v, j = E.jeton = { stop: false }, { mode, i, j: fin, fondu } = E.fait, poids = $c("clipPoids");
    try {
      const { ips: max, ...voulu } = QUALITES[E.r.qualite], c0 = zone(v); let regl = { q: voulu.q, cote: Math.min(voulu.cote, Math.max(c0.l, c0.h)) }, pente, res = null, fait = 0; const div = Math.max(1, Math.ceil(v.ips / (max * 1.03))), ips = v.ips / div, e = E.div / div;
      const images = plan(mode, Math.round(i * e), Math.round(fin * e), Math.round(fondu * ips));
      poids.textContent = "Préparation…"; const depart = regl;
      if (images.length > 60) {   // le bon réglage d'abord, sur un court extrait : une seule vraie passe ensuite
        const p1 = await estimer(v, images, ips, regl, j); garde(j);
        if (p1 > POIDS * 0.9) { const p2 = await estimer(v, images, ips, { ...regl, q: Math.min(56, regl.q + 12) }, j); garde(j); pente = borne(Math.log2(p1 / p2) / (Math.min(56, regl.q + 12) - regl.q), 0.04, 0.25); regl = alleger(regl, p1, POIDS * 0.8, pente); }
      }
      for (let passe = 0; ; passe++) {   // une deuxième passe seulement si la prévision était fausse ; le pourcentage ne recule jamais
        let octets = 0, vues = 0, trop = 0; const base = fait, jp = { get stop() { return j.stop || trop > 0; } };
        try { res = await ecrire(v, images, ips, regl, jp, p => { fait = base + (1 - base) * p; poids.textContent = `Préparation… ${Math.floor(fait * 100)} %`; }, { pese: o => { octets += o; vues++; if (passe < 3 && vues > 30 && vues > images.length * 0.2 && octets / vues * images.length > POIDS * 1.15) trop = octets / vues * images.length; } }); } catch (e) { if (j.stop || !trop) throw e; }
        garde(j); if (!trop && res.o.length <= POIDS) break; if (passe === 3) throw new Error("animation trop lourde, raccourcis le passage");
        regl = alleger(regl, trop || res.o.length, POIDS * 0.75, pente);
      }
      const alleges = regl.q !== depart.q || regl.cote !== depart.cote;
      E.sortie = { ...res, url: URL.createObjectURL(new Blob([res.o], { type: "video/webm" })), duree: images.length / ips };
      poids.textContent = `${sec(E.sortie.duree)}, ${res.l} × ${res.h}, ${Math.round(ips)} images/s, ${(res.o.length / 1e6).toFixed(1).replace(".", ",")} Mo${alleges ? " (allégée pour tenir dans 20 Mo : un passage plus court ou un cadre plus serré serait plus net)" : ""}`; $c("clipOk").disabled = false; if (E.vue === "resultat") montrer("resultat");
    } catch (e) { if (!j.stop) { console.warn(e); if (secourir(v)) return preparer(); poids.textContent = "Préparation impossible : " + (e.message || e); } }
  }

  function afficherReglages() {
    $c("clipBoucle").checked = E.r.boucle; $c("clipRaccordL").hidden = !E.r.boucle; $c("clipRaccord").value = E.r.raccord; $c("clipQualite").value = E.r.qualite;
  }
  const possible = () => typeof VideoEncoder !== "undefined" && typeof VideoDecoder !== "undefined" && typeof OffscreenCanvas !== "undefined";
  // ok({ o, l, h, une, image }) est appelé avec l'animation prête
  async function ouvrir(f, titre, ok) {
    if (!possible()) return toast("Ce navigateur ne sait pas créer d'animation : essaie avec Chrome ou Edge à jour");
    fermer(); const n = E.n = (E.n || 0) + 1; Object.assign(E, { r: reglages(), ok, nf: 0, f0: null, ajoute: false, boucles: [], fait: null, essai: null }); fermerCadre(); $c("clipTitre").textContent = titre; afficherReglages(); $c("clipPoids").textContent = ""; $c("clipChoix").innerHTML = ""; dire("Ouverture de la vidéo…"); $c("clipOk").disabled = true; $c("clipCorps").inert = true;
    const src = $c("clipSrc"); E.urlSrc = URL.createObjectURL(f); src.src = E.urlSrc; for (const i of ["clipSrc", "clipFini", "clipVite"]) $c(i).hidden = i !== "clipSrc"; $c("clipDlg").showModal();
    try {
      const v = await ouvrirVideo(f); if (n !== E.n || !$c("clipDlg").open) return v.e.dispose && v.e.dispose();
      E.v = v; $c("clipCorps").inert = false; $c("clipCurseur").max = v.duree; E.debut = 0; E.fin = Math.min(v.duree, v.duree <= MAX_S ? v.duree : 6); montrer("video"); cadrer();
      if (v.duree <= MAX_S) analyser(); else dire("Lance la vidéo et appuie sur « Début ici » puis « Fin ici » autour du moment à garder (15 s au plus).");
    } catch (e) { if (n !== E.n) return; console.warn(e); dire("Impossible : " + (e.message || e)); }
  }
  function fermer() {
    E.n = (E.n || 0) + 1; clearTimeout(E.attente); cancelAnimationFrame(E.raf); if (!E.r) return; oublier(); jeter(); const src = $c("clipSrc"); src.pause(); src.removeAttribute("src"); src.load(); if (E.urlSrc) URL.revokeObjectURL(E.urlSrc);
    if (E.v && E.v.e.dispose) E.v.e.dispose(); E.v = E.urlSrc = E.sig = E.essai = null; E.nf++;
  }
  async function valider() {
    const s = E.sortie; if (!s || E.ajoute) return; E.ajoute = true; const [t, x] = toile(s.l, s.h), k = E.r.boucle ? 0.25 : 0.6;
    try { const im = E.apercu[Math.floor(E.apercu.length * k)], y = await presse(E.v.film.getSample(temps(E.v, E.ipsA, im.t))); if (y) { peindre(y, x, E.v, s.l, s.h); y.close(); } } catch { x.drawImage(E.petit[0], 0, 0, s.l, s.h); }
    const image = t.transferToImageBitmap(), ok = E.ok, une = !E.r.boucle; $c("clipDlg").close(); ok({ o: s.o, une, image });
  }
  function init() {
    const src = $c("clipSrc");
    $c("clipDlg").addEventListener("close", fermer); $c("clipOk").addEventListener("click", valider);
    for (const e of ["timeupdate", "seeked", "loadedmetadata"]) src.addEventListener(e, () => E.v && tete());
    const lecture = $c("clipLire"), libelle = () => { lecture.textContent = src.paused ? "▶ Lire" : "❚❚ Pause"; }; src.addEventListener("play", libelle); src.addEventListener("pause", libelle);
    src.addEventListener("error", () => { if (E.v) dire("Ce fichier ne se lit pas ici en direct, mais le découpage fonctionne : règle le passage sur la frise."); });
    lecture.addEventListener("click", () => src.paused ? src.play().catch(() => {}) : src.pause()); src.addEventListener("click", () => lecture.click());
    $c("clipCurseur").addEventListener("input", e => placer(+e.target.value));
    $c("clipIciD").addEventListener("click", () => { const s = src.currentTime; passage(s, E.fin > s && E.fin - s <= MAX_S ? E.fin : s + 6, "d"); cadrer(); clearTimeout(E.attente); if (src.paused) E.attente = setTimeout(analyser, 1500); });
    $c("clipIciF").addEventListener("click", () => { const s = src.currentTime; src.pause(); passage(E.debut < s && s - E.debut <= MAX_S ? E.debut : s - 6, s, "f"); cadrer(); analyser(); });
    $c("clipVues").addEventListener("click", e => { const b = e.target.closest("button"); if (b && E.v && !E.essai) montrer(b.dataset.vue); });
    $c("clipChoix").addEventListener("click", e => { const b = e.target.closest("[data-k]"); if (b) { E.choix = +b.dataset.k; choisir(); } });
    $c("clipBoucle").addEventListener("change", e => { E.r.boucle = e.target.checked; retenir(); afficherReglages(); chercher(); });
    $c("clipRaccord").addEventListener("change", e => { E.r.raccord = e.target.value; chercher(); });
    $c("clipQualite").addEventListener("change", e => { E.r.qualite = e.target.value; retenir(); preparer(); });
    for (const [i, bout] of [["clipD", "d"], ["clipF", "f"]]) {
      const b = $c(i), aller = s => { montrer("video"); passage(bout === "d" ? s : E.debut, bout === "f" ? s : E.fin, bout); placer(bout === "d" ? E.debut : E.fin); };
      b.addEventListener("pointerdown", e => { e.preventDefault(); b.focus(); b.setPointerCapture(e.pointerId); });
      b.addEventListener("pointermove", e => { if (!b.hasPointerCapture(e.pointerId)) return; const r = $c("clipFrise").getBoundingClientRect(); aller(E.f0 + (e.clientX - r.left) / r.width * E.fl); });
      b.addEventListener("pointerup", cadrer);
      b.addEventListener("keydown", e => { const p = { ArrowLeft: -0.1, ArrowRight: 0.1, PageDown: -1, PageUp: 1 }[e.key]; if (!p) return; e.preventDefault(); aller((bout === "d" ? E.debut : E.fin) + p); cadrer(); });
    }
    $c("clipRecadrer").addEventListener("click", () => E.v && recadrer()); $c("clipCadreOk").addEventListener("click", () => finirCadre("ok")); $c("clipCadreTout").addEventListener("click", () => finirCadre("tout"));
    $c("clipRapport").addEventListener("change", () => { if (E.essai && rapport()) { E.essai = proportion(E.essai, rapport(), E.v.l, E.v.h); cadreAffiche(); } });
    const cadre = $c("clipCadre"); let tire = null; new ResizeObserver(cadreAffiche).observe($c("clipScene"));
    cadre.addEventListener("pointerdown", e => { if (!E.essai) return; e.preventDefault(); cadre.focus(); cadre.setPointerCapture(e.pointerId); tire = { prise: e.target.dataset.prise || "m", x: e.clientX, y: e.clientY, c: { ...E.essai } }; });
    cadre.addEventListener("pointermove", e => { if (!tire || !E.essai) return; const { k } = affichage(); E.essai = tirer(tire.c, tire.prise, (e.clientX - tire.x) / k, (e.clientY - tire.y) / k, E.v.l, E.v.h, rapport()); cadreAffiche(); });
    for (const n of ["pointerup", "pointercancel"]) cadre.addEventListener(n, () => { tire = null; });
    cadre.addEventListener("keydown", e => { const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (e.key === "Enter" && E.essai) { e.preventDefault(); return finirCadre("ok"); } if (!d || !E.essai) return; e.preventDefault(); const p = E.v.l / 100; E.essai = tirer(E.essai, e.shiftKey ? "se" : "m", d[0] * p, d[1] * p, E.v.l, E.v.h, rapport()); cadreAffiche(); });
    $c("clipFrise").addEventListener("click", e => { const r = e.currentTarget.getBoundingClientRect(); montrer("video"); placer(E.f0 + (e.clientX - r.left) / r.width * E.fl); });
  }
  return { init, ouvrir, possible, boucles, demiTours, plan, juger, cadence, alleger, tirer, proportion, PX, E };
})();
if (typeof module !== "undefined") module.exports = Clip;
