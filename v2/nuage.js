/* Le compte, en LECTURE SEULE. Aucune fonction d'écriture de Firestore n'est prise dans la bibliothèque (tests/lecture_seule.py et tests/regles.test.js le vérifient).
   Même projet et même nom interne que la v1 (« pioche ») : la connexion Google déjà faite sert ici aussi. On n'écrit pas `pioche.nuage` et on ne déconnecte jamais la v1. */
const CONFIG = { apiKey: "AIzaSyBd-sd5jb73kLzBydL59U3DVR2e2KOUqlo", authDomain: "dig-perso.firebaseapp.com", projectId: "dig-perso", messagingSenderId: "606485380567", appId: "1:606485380567:web:878d1fcdd5cf379e53df92" };   // publique par nature, comme dans la v1
const SDK = "https://www.gstatic.com/firebasejs/11.0.2/";
export const MEDIAS = ["serie", "anime", "film", "manga", "livre", "dev", "captures"];
let F = null, uid = null, stops = [], ouvre = null, session = null, tour = 0;
async function charger() {
  if (F) return F; const [{ initializeApp }, au, fs] = await Promise.all(["app", "auth", "firestore"].map(x => import(`${SDK}firebase-${x}.js`)));
  const app = initializeApp(CONFIG, "pioche"), { initializeFirestore, memoryLocalCache, doc, getDoc, onSnapshot } = fs, { getAuth, onAuthStateChanged, getRedirectResult, signInWithPopup, GoogleAuthProvider } = au;
  return F = { auth: getAuth(app), db: initializeFirestore(app, { localCache: memoryLocalCache() }), doc, getDoc, onSnapshot, onAuthStateChanged, getRedirectResult, signInWithPopup, GoogleAuthProvider };
}
const message = e => ({ "auth/network-request-failed": "pas de réseau", "auth/unauthorized-domain": "site non autorisé dans Firebase", "auth/popup-blocked": "fenêtre de connexion bloquée", "permission-denied": "accès refusé par le compte" })[e && e.code] || "connexion impossible";
/** etat("connexion" | "ok" | "hors" | "erreur", message) ; recu(doc, quoi, valeur) */
export async function ouvrir({ etat, recu, sans18 = false }) {
  if (ouvre) return ouvre; etat("connexion");
  const mien = ++tour; ouvre = (async () => { const f = await charger(); await f.getRedirectResult(f.auth).catch(() => {}); if (mien !== tour) return; session = f.onAuthStateChanged(f.auth, u => { if (mien !== tour) return; ecoutes(); if (!u) return etat("hors"); uid = u.uid; suivre(etat, recu, sans18); }); })().catch(e => { ouvre = null; etat("erreur", message(e)); });
  return ouvre;
}
export async function connecter(h) {
  try { const f = await charger(); const p = new f.GoogleAuthProvider(); p.setCustomParameters({ prompt: "select_account" }); await ouvrir(h); if (f.auth.currentUser) return; /* session déjà ouverte par l'appli actuelle */ await f.signInWithPopup(f.auth, p); }
  catch (e) { if (["auth/popup-closed-by-user", "auth/cancelled-popup-request"].includes(e && e.code)) return h.etat("hors"); h.etat("erreur", message(e)); }
}
const ecoutes = () => { stops.forEach(f => f()); stops = []; uid = null; };
/** arrête tout ici ; la session Google, partagée avec l'appli actuelle, reste ouverte */
export function fermer() { tour++; ecoutes(); if (typeof session === "function") session(); session = null; ouvre = null; }
const ref = (...c) => F.doc(F.db, "utilisateurs", uid, ...c);
function suivre(etat, recu, sans18) {   // contenu 18+ éteint : « En développement » et Captures ne sont pas demandés
  const rate = e => etat("erreur", message(e)), ecoute = (chemin, doc, quoi) => stops.push(F.onSnapshot(ref(...chemin), s => { if (!s.metadata.hasPendingWrites) { recu(doc, quoi, s.exists() ? s.data() : null); etat("ok"); } }, rate));
  ecoute(["pioche", "etat"], "pioche", "etat"); F.getDoc(ref("pioche", "base")).then(s => s.exists() && recu("pioche", "base", s.data())).catch(rate);
  for (const m of MEDIAS) if (!sans18 || m !== "dev" && m !== "captures") for (const [quoi, nom] of [["liste", m + "_liste"], ["robot", m], ["etat", m + "_etat"]]) if (m !== "captures" || quoi === "etat") ecoute(["dig", nom], m, quoi);
}
export const connecte = () => !!uid;
/** paquet JSON compressé écrit par un robot */
export async function lirePaquet(nom) { if (!uid) throw new Error("pas connecté"); const s = await F.getDoc(ref("dig", nom)); if (!s.exists()) return null; const d = s.data(), o = d.gz.toUint8Array(); return { nom, maj: d.maj, noms: d.noms ?? null, nb: d.nb ?? null, gz: o.slice().buffer }; }
/** une capture : en grand (`n` morceaux) ou sa vignette (`id_m`) */
export async function lireCapture(id, n = 1) {
  if (!uid) throw new Error("pas connecté"); const l = await Promise.all(Array.from({ length: n }, (_, k) => F.getDoc(ref("dig", "capture_" + (k ? `${id}_p${k}` : id))))); if (l.some(s => !s.exists())) return null;
  const m = l.map(s => s.data().img.toUint8Array()), o = new Uint8Array(m.reduce((t, x) => t + x.length, 0)); let p = 0; for (const x of m) { o.set(x, p); p += x.length; } return o;
}
