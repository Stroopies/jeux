// GIF -> vidéo WebM, dans le navigateur, sans bibliothèque : même animation, en général 5 à 20 fois plus légère (l'espace gratuit est de 1 Go).
// Décodage : ImageDecoder ; encodage : VideoEncoder (VP9, sinon VP8) ; le fichier WebM est écrit ici. Rend null si l'appareil ne sait pas faire.
const GifVideo = (() => {
  const octets = (...l) => { const o = new Uint8Array(l.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of l) { o.set(x, p); p += x.length; } return o; };
  const entier = (n, t = 0) => { const l = []; do { l.unshift(n % 256); n = Math.floor(n / 256); } while (n > 0 || l.length < t); return Uint8Array.from(l); };
  const taille = n => { const o = entier(n, 8); o[0] = 1; return o; };   // longueur EBML sur 8 octets
  const bloc = (id, d) => octets(entier(id), taille(d.length), d), texte = t => new TextEncoder().encode(t);
  const reel = v => { const b = new ArrayBuffer(8); new DataView(b).setFloat64(0, v); return new Uint8Array(b); };
  // images : [{ t: ms, cle: bool, o: octets }] ; duree en ms
  function webm(images, { l, h, codec, duree, ips }) {
    const tete = bloc(0x1A45DFA3, octets(bloc(0x4286, entier(1)), bloc(0x42F7, entier(1)), bloc(0x42F2, entier(4)), bloc(0x42F3, entier(8)), bloc(0x4282, texte("webm")), bloc(0x4287, entier(4)), bloc(0x4285, entier(2))));
    const infos = bloc(0x1549A966, octets(bloc(0x2AD7B1, entier(1000000)), bloc(0x4489, reel(duree)), bloc(0x4D80, texte("Dig")), bloc(0x5741, texte("Dig"))));
    const piste = bloc(0x1654AE6B, bloc(0xAE, octets(bloc(0xD7, entier(1)), bloc(0x73C5, entier(1)), bloc(0x9C, entier(0)), bloc(0x83, entier(1)), bloc(0x86, texte(codec)), ips ? bloc(0x23E383, entier(Math.round(1e9 / ips))) : new Uint8Array(0), bloc(0xE0, octets(bloc(0xB0, entier(l)), bloc(0xBA, entier(h)))))));
    const groupes = []; for (const i of images) { const g = groupes[groupes.length - 1]; if (!g || i.cle || i.t - g[0].t > 30000) groupes.push([i]); else g.push(i); }
    const grappes = groupes.map(g => bloc(0x1F43B675, octets(bloc(0xE7, entier(g[0].t)), ...g.map(i => bloc(0xA3, octets(Uint8Array.of(0x81), entier(i.t - g[0].t, 2), Uint8Array.of(i.cle ? 0x80 : 0), i.o))))));
    return octets(tete, bloc(0x18538067, octets(infos, piste, ...grappes)));
  }
  async function convertir(o, type, cote = 1920) {
    if (typeof ImageDecoder === "undefined" || typeof VideoEncoder === "undefined" || !(await ImageDecoder.isTypeSupported(type))) return null;
    const dec = new ImageDecoder({ data: o, type }); await dec.tracks.ready; await dec.completed; const n = dec.tracks.selectedTrack.frameCount; if (n < 2) { dec.close(); return null; }
    let enc = null, codec = "", erreur = null; const images = [];
    try {
      const un = (await dec.decode({ frameIndex: 0 })).image, r = Math.min(1, cote / Math.max(un.displayWidth, un.displayHeight)), pair = x => Math.max(2, Math.round(x * r / 2) * 2), l = pair(un.displayWidth), h = pair(un.displayHeight); un.close();
      const toile = new OffscreenCanvas(l, h), x = toile.getContext("2d"); let t = 0;
      const dessiner = async i => { const { image } = await dec.decode({ frameIndex: i }); x.fillStyle = "#000"; x.fillRect(0, 0, l, h); x.drawImage(image, 0, 0, l, h); const d = image.duration || 0; image.close(); return d <= 10000 ? 100000 : d; };   // comme les navigateurs : 0 ou 10 ms = 100 ms
      const coder = async (us, cle) => { const f = new VideoFrame(toile, { timestamp: us }); enc.encode(f, { keyFrame: cle }); f.close(); while (enc.encodeQueueSize > 6 && !erreur) await new Promise(r => setTimeout(r, 5)); if (erreur) throw erreur; };
      const premier = await dessiner(0), base = { width: l, height: h, bitrate: Math.min(12e6, Math.max(4e5, l * h * Math.min(30, 1e6 / premier) * 0.16)), latencyMode: "quality" };
      for (const [c, nom] of [["vp09.00.41.08", "V_VP9"], ["vp8", "V_VP8"]]) if ((await VideoEncoder.isConfigSupported({ ...base, codec: c }).catch(() => ({}))).supported) { codec = nom; base.codec = c; break; }
      if (!codec) return null;
      enc = new VideoEncoder({ output: c => { const b = new Uint8Array(c.byteLength); c.copyTo(b); images.push({ t: Math.round(c.timestamp / 1000), cle: c.type === "key", o: b }); }, error: e => { erreur = e; } }); enc.configure(base);
      await coder(0, true); t = premier;
      for (let i = 1; i < n; i++) { const d = await dessiner(i); await coder(t, i % 150 === 0); t += d; }
      await coder(t - 5000, false);   // la dernière image reste affichée toute sa durée
      await enc.flush(); if (erreur) throw erreur;
      return webm(images, { l, h, codec, duree: t / 1000 });
    } finally { dec.close(); if (enc && enc.state !== "closed") enc.close(); }
  }
  // Images données une à une (toile) -> WebM à cadence fixe et qualité constante : q de 0 (parfait) à 63. Utilisé par clip.js
  async function coder(suite, { l, h, ips, n, q, garde = () => {}, avance = () => {}, cles = null, pese = () => {} }) {
    const base = { width: l, height: h, framerate: ips, latencyMode: "quality" }, debit = Math.min(4e7, l * h * Math.min(60, ips) * 0.16 * 2 ** ((33 - q) / 8)); let choix = null, erreur = null, k = 0; const images = [];
    for (const [c, nom, cle] of [["vp09.00.51.08", "V_VP9", "vp9"], ["vp8", "V_VP8", ""]]) for (const r of (cle ? [{ bitrateMode: "quantizer" }, { bitrate: debit }] : [{ bitrate: debit }]).flatMap(r => [{ ...r, hardwareAcceleration: "prefer-software" }, r]))
      if (!choix && (await VideoEncoder.isConfigSupported({ ...base, codec: c, ...r }).catch(() => ({}))).supported) choix = { config: { ...base, codec: c, ...r }, nom, cle: r.bitrateMode ? cle : "" };
    if (!choix) throw new Error("cet appareil ne sait pas écrire de vidéo WebM");
    const enc = new VideoEncoder({ output: c => { const b = new Uint8Array(c.byteLength); c.copyTo(b); images.push({ t: Math.round(c.timestamp / 1000), cle: c.type === "key", o: b }); pese(b.length, c.type === "key"); }, error: e => { erreur = e; } }); enc.configure(choix.config);
    try {
      for await (const toile of suite) {
        garde(); const f = new VideoFrame(toile, { timestamp: Math.round(k * 1e6 / ips), duration: Math.round(1e6 / ips) }); enc.encode(f, { keyFrame: k % 300 === 0 || !!cles && cles.has(k), ...(choix.cle ? { [choix.cle]: { quantizer: q } } : {}) }); f.close(); k++;
        const t0 = performance.now(); while (enc.encodeQueueSize > 4 && !erreur) { if (performance.now() - t0 > 25000) throw new Error("écriture bloquée"); await new Promise(r => setTimeout(r, 4)); } if (erreur) throw erreur; avance(k / n);
      }
      await Promise.race([enc.flush(), new Promise((_, non) => setTimeout(() => non(new Error("écriture bloquée")), 60000))]); if (erreur) throw erreur; garde();
      return webm(images, { l, h, codec: choix.nom, duree: k * 1000 / ips, ips });
    } finally { if (enc.state !== "closed") enc.close(); }
  }
  return { convertir, coder, webm };
})();
if (typeof module !== "undefined") module.exports = GifVideo;
