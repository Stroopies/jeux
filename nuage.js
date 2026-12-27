// Pioche — synchronisation entre appareils (lot 2), chargée à la demande par app.js.
// Projet Firebase propre à Dig (« dig-perso », base à Paris, offre gratuite), séparé de Sillons le 26/12/2026 pour que l'un ne puisse
// jamais remplir ou bloquer l'autre. Les règles réservent utilisateurs/{uid}/… au seul compte de Gaylor. Configuration web publique par nature.
const CONFIG = {
  apiKey: "AIzaSyBd-sd5jb73kLzBydL59U3DVR2e2KOUqlo",
  authDomain: "dig-perso.firebaseapp.com",
  projectId: "dig-perso",
  storageBucket: "dig-perso.firebasestorage.app",
  messagingSenderId: "606485380567",
  appId: "1:606485380567:web:878d1fcdd5cf379e53df92",
};
const SDK = "https://www.gstatic.com/firebasejs/11.0.2/";

// Fusion de deux états : pour chaque jeu, la modification la plus récente gagne (une suppression est une modification).
export function fusionner(a, b) {
  const jeux = { ...(a?.jeux || {}) };
  for (const [id, e] of Object.entries(b?.jeux || {}))
    if (!jeux[id] || (e?.maj || 0) > (jeux[id].maj || 0)) jeux[id] = e;
  const ra = a?.reglages || {}, rb = b?.reglages || {};
  const reglages = (rb.maj || 0) > (ra.maj || 0) ? rb : ra;
  return { jeux, reglages };
}
const canon = x => JSON.stringify(x, (k, v) => v && typeof v === "object" && !Array.isArray(v)
  ? Object.keys(v).sort().reduce((o, c) => (o[c] = v[c], o), {}) : v);

let fb = null, ref = null, stop = null, dernierDistant = "", minuteur = 0, hooks = null;
let enCours = false;   // fenêtre de connexion Google ouverte
export const NU = { user: null, etat: "hors", err: "" };

const modules = () => Promise.all(["app", "auth", "firestore"].map(x => import(`${SDK}firebase-${x}.js`)));
export const prechauffer = modules;
async function charger() {
  if (fb) return fb;
  const [a, au, fs] = await modules();
  const app = a.initializeApp(CONFIG, "pioche");
  const auth = au.getAuth(app);
  let db; try { db = fs.initializeFirestore(app, { localCache: fs.memoryLocalCache() }); } catch { db = fs.getFirestore(app); }
  fb = { app, auth, db, au, fs };
  au.onAuthStateChanged(auth, u => {
    if (u) return demarrer(u);
    arreter(); NU.user = null;
    if (NU.etat === "connexion" && !enCours) { NU.etat = "hors"; NU.err = "session expirée, reconnecte-toi"; signal(); NU.err = ""; }   // les copies locales restent
  });
  return fb;
}

const signal = () => hooks?.etat(NU);
const message = e => ({ "auth/network-request-failed": "pas de réseau", "auth/unauthorized-domain": "ce site n'est pas autorisé dans le projet Firebase", "auth/popup-blocked": "fenêtre de connexion bloquée" })[e?.code]
  || String(e?.message || "erreur inconnue").replace(/^Firebase: /, "");

// hooks = { lire(): état local, ecrire(état fusionné), etat(NU) }
export async function init(h) {
  hooks = h;
  let connecte = null; try { connecte = localStorage.getItem("pioche.nuage"); } catch {}
  if (!connecte) return;
  NU.etat = "connexion"; signal();
  try {
    const { auth, au } = await charger();
    await au.getRedirectResult(auth).catch(() => {});
  } catch (e) { NU.etat = "hors"; NU.err = message(e); signal(); }
}

export async function connecter() {
  NU.err = ""; NU.etat = "connexion"; enCours = true; signal();
  try {
    const { auth, au } = await charger();
    const p = new au.GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" });
    try { await au.signInWithPopup(auth, p); }
    catch (e) {
      if (e.code === "auth/popup-closed-by-user" || e.code === "auth/cancelled-popup-request") { NU.etat = "hors"; signal(); return; }
      if (!["auth/popup-blocked", "auth/operation-not-supported-in-environment", "auth/web-storage-unsupported"].includes(e.code)) throw e;
      try { localStorage.setItem("pioche.nuage", "1"); } catch {}
      await au.signInWithRedirect(auth, p);
    }
  } catch (e) { NU.etat = "hors"; NU.err = message(e); signal(); }
  finally { enCours = false; }
}

export async function deconnecter() {
  try { const { auth, au } = await charger(); await au.signOut(auth); } catch {}
  try { localStorage.removeItem("pioche.nuage"); } catch {}
  arreter(); NU.user = null; NU.etat = "hors"; signal();
}

function demarrer(u) {
  arreter();
  try { localStorage.setItem("pioche.nuage", "1"); } catch {}
  NU.user = { uid: u.uid, nom: u.displayName || u.email || "" }; NU.etat = "synchro"; signal();
  const { db, fs } = fb;
  synchroBase(u).catch(e => console.warn("Notes importées non synchronisées", e));
  ref = fs.doc(db, "utilisateurs", u.uid, "pioche", "etat");
  stop = fs.onSnapshot(ref, snap => {
    if (snap.metadata.hasPendingWrites) return;
    const distant = snap.exists() ? snap.data() : { jeux: {}, reglages: {} };
    dernierDistant = canon({ jeux: distant.jeux || {}, reglages: distant.reglages || {} });
    const local = hooks.lire();
    const fus = fusionner(local, distant);
    if (canon(fus) !== canon({ jeux: local.jeux || {}, reglages: local.reglages || {} })) hooks.ecrire(fus);
    NU.etat = "ok"; NU.err = ""; signal();
    if (canon(fus) !== dernierDistant) envoyer(0);   // ce téléphone avait des changements que le nuage n'a pas
  }, e => { NU.etat = "erreur"; NU.err = message(e); signal(); });
}

// Notes importées du sheet : un document à part, écrit une seule fois, relu pour confirmer
async function synchroBase(u) {
  const { db, fs } = fb, doc = fs.doc(db, "utilisateurs", u.uid, "pioche", "base");
  const lire = async () => { const s = await fs.getDocFromServer(doc); return s.exists() && Array.isArray(s.data().notes) && s.data().notes.length ? s.data().notes : null; };
  const locale = hooks.lireBase();
  let enLigne = await lire();
  if (!enLigne && locale) { await fs.setDoc(doc, { notes: locale, maj: Date.now() }); enLigne = await lire(); }
  if (!enLigne) return;
  if (!locale) return hooks.baseRecue(enLigne);
  hooks.baseEnLigne();
}

// Listes des autres médias (Dig) : lues par le robot, jamais publiées. Relue après écriture.
export async function ecrireListe(media, titres) {
  if (!NU.user) throw new Error("pas connecté");
  const { db, fs } = fb, doc = fs.doc(db, "utilisateurs", NU.user.uid, "dig", media + "_liste");
  await fs.setDoc(doc, { titres, maj: Date.now() });
  if ((await fs.getDocFromServer(doc)).data()?.titres?.length !== titres.length) throw new Error("vérification échouée");
}

// Les captures gèrent déjà leurs envois (image d'abord, puis fiche) : pas de file d'attente pour elles
const A = globalThis.Attente, gardees = media => !!A && media !== "captures", renvoyes = new Set();
// Suit les trois documents d'un média : liste importée, données du robot, actions de l'utilisateur
export function suivreMedia(media, cb) {
  const { db, fs } = fb, d = nom => fs.doc(db, "utilisateurs", NU.user.uid, "dig", nom), err = e => cb("erreur", message(e));
  const stops = [["liste", media + "_liste"], ["robot", media], ["etat", media + "_etat"]]
    .map(([quoi, nom]) => fs.onSnapshot(d(nom), s => {
      if (s.metadata.hasPendingWrites) return;
      const v = s.exists() ? s.data() : null;
      if (quoi !== "etat" || !gardees(media)) return cb(quoi, v);
      cb(quoi, { ...(v || {}), series: A.fusion(media, v && v.series) });
      // écrites hors ligne avant la fermeture de l'appli : elles repartent, une fois par ouverture
      const lot = A.lot(media); if (!renvoyes.has(media) && Object.keys(lot).length) { renvoyes.add(media); ecrireEtats(media, lot).catch(() => renvoyes.delete(media)); }
    }, err));
  return () => stops.forEach(f => f());
}
// Paquet JSON gzip écrit par le robot (catalogue, index de recherche)
export async function lirePaquet(nom) {
  const { db, fs } = fb, s = await fs.getDoc(fs.doc(db, "utilisateurs", NU.user.uid, "dig", nom));
  if (!s.exists()) return null;
  const flux = new Blob([s.data().gz.toUint8Array()]).stream().pipeThrough(new DecompressionStream("gzip"));
  return { maj: s.data().maj, noms: s.data().noms, nb: s.data().nb, donnees: await new Response(flux).json() };
}
// Une entrée par œuvre ({id: entrée ou null pour effacer}) : deux appareils ne s'écrasent pas
export async function ecrireEtats(media, lot) {
  if (gardees(media)) A.mettre(media, lot);   // d'abord sur l'appareil
  const { db, fs } = fb, doc = fs.doc(db, "utilisateurs", NU.user.uid, "dig", media + "_etat"), ids = Object.keys(lot);
  const series = Object.fromEntries(ids.map(id => [id, lot[id] ? JSON.parse(JSON.stringify(lot[id])) : fs.deleteField()]));
  await fs.setDoc(doc, { series }, { mergeFields: ids.map(id => new fs.FieldPath("series", id)) });   // ne finit qu'une fois reçu par le nuage
  if (gardees(media)) A.confirmer(media, lot);
}

// Images de ses captures (jeux 18+), privées : un document par image, `id_m` pour la vignette
const docCapture = id => fb.fs.doc(fb.db, "utilisateurs", NU.user.uid, "dig", "capture_" + id);
const MORCEAU = 900000;   // un document est limité à 1 Mo : un GIF est coupé en morceaux (id, id_p1, id_p2…). Rend leur nombre
export async function ecrireCapture(id, grande, mini) {
  const { fs } = fb, maj = Date.now(), n = Math.max(1, Math.ceil(grande.length / MORCEAU)), mettre = (nom, o) => fs.setDoc(docCapture(nom), { img: fs.Bytes.fromUint8Array(o), maj });
  for (let k = 0; k < n; k++) await mettre(k ? `${id}_p${k}` : id, grande.slice(k * MORCEAU, (k + 1) * MORCEAU));
  await mettre(id + "_m", mini); return n;
}
export async function lireCapture(id, n = 1) {
  const l = await Promise.all(Array.from({ length: n }, (_, k) => fb.fs.getDoc(docCapture(k ? `${id}_p${k}` : id)))); if (l.some(s => !s.exists())) return null;
  const m = l.map(s => s.data().img.toUint8Array()), o = new Uint8Array(m.reduce((t, x) => t + x.length, 0)); let p = 0; for (const x of m) { o.set(x, p); p += x.length; } return o;
}
export async function effacerCapture(id, n = 1) { const b = fb.fs.writeBatch(fb.db); for (let k = 0; k < n; k++) b.delete(docCapture(k ? `${id}_p${k}` : id)); b.delete(docCapture(id + "_m")); await b.commit(); }

function arreter() { stop?.(); stop = null; ref = null; }

// Appelé par app.js à chaque changement local
export function changement() { if (ref) { clearTimeout(minuteur); minuteur = setTimeout(() => envoyer(0), 1500); } }

async function envoyer() {
  if (!ref) return;
  const local = hooks.lire(), doc = { jeux: local.jeux || {}, reglages: local.reglages || {} };
  if (canon(doc) === dernierDistant) return;
  try {
    await fb.fs.setDoc(ref, { ...doc, maj: Date.now(), app: "Pioche" });
    dernierDistant = canon(doc); NU.etat = "ok"; NU.err = "";
  } catch (e) { NU.etat = "erreur"; NU.err = message(e); }
  signal();
}
