/* GARDE-FOU DE L'ESSAI, chargé avant tout autre script (page et Worker). La v2 partage le navigateur et le compte de la v1 : ici, écrire chez elle est impossible.
   Permis : ses propres clés et bases, et la session de connexion que Firebase gère lui-même. Tout le reste lève une erreur et est compté dans REFUS.
   Il vaut aussi pour les bibliothèques d'autrui (Firebase, connexion Google, mediabunny) : elles passent par les mêmes portes du navigateur. */
(() => {
  const g = globalThis; if (g.REFUS) return; const REFUS = g.REFUS = [];
  const non = quoi => { REFUS.push(quoi); throw new Error("Essai en lecture seule : écriture refusée"); };
  const CLES = /^(dig2\.|etagere\.|firebase:|__sak$)/, BASES = /^(dig2|dig\.boites|firebaseLocalStorageDb|firebase-heartbeat-database|validate-browser-context-for-indexeddb-analytics-module)$/, CACHES = /^dig2-/, LUE = "pioche.copies";
  const envelopper = (o, nom, f) => { const v = o && o[nom]; if (typeof v !== "function") return; Object.defineProperty(o, nom, { value: function (...a) { f.call(this, ...a); return v.apply(this, a); }, writable: false, configurable: false }); };
  if (g.Storage) {
    const local = s => { try { return s === g.localStorage; } catch { return true; } }, cle = quoi => function (k) { if (local(this) && !CLES.test(k)) non(`${quoi} localStorage`); };
    envelopper(g.Storage.prototype, "setItem", cle("écrire")); envelopper(g.Storage.prototype, "removeItem", cle("effacer")); envelopper(g.Storage.prototype, "clear", function () { if (local(this)) non("vider localStorage"); });
  }
  if (g.IDBFactory) {
    // « pioche.copies » (ses captures en grand) : ouverte sans numéro de version, donc jamais modifiée ni créée, et lue seulement
    envelopper(g.IDBFactory.prototype, "open", (n, v) => { if (!(n === LUE && v === undefined) && !BASES.test(n)) non("ouvrir une autre base : " + n); });
    envelopper(g.IDBFactory.prototype, "deleteDatabase", n => { if (!/^(dig2|dig\.boites|validate-browser-context-for-indexeddb-analytics-module)$/.test(n)) non("effacer une autre base"); });
    const sienne = function () { if (this.name === LUE) non("modifier ses copies"); };
    envelopper(g.IDBDatabase.prototype, "transaction", function (_, mode) { if (this.name === LUE && mode && mode !== "readonly") non("écrire dans ses copies"); }); envelopper(g.IDBDatabase.prototype, "createObjectStore", sienne); envelopper(g.IDBDatabase.prototype, "deleteObjectStore", sienne);
  }
  if (g.CacheStorage) for (const f of ["open", "delete"]) envelopper(g.CacheStorage.prototype, f, n => { if (!CACHES.test(n)) non("autre cache"); });
  // Fichiers de l'appareil : l'essai ne demande aucun dossier et n'écrit aucun fichier
  for (const f of ["showDirectoryPicker", "showSaveFilePicker"]) if (typeof g[f] === "function") envelopper(g, f, () => non("dossier de l'appareil"));
  if (g.FileSystemFileHandle) for (const f of ["createWritable", "createSyncAccessHandle"]) envelopper(g.FileSystemFileHandle.prototype, f, () => non("écrire un fichier")); if (g.FileSystemDirectoryHandle) envelopper(g.FileSystemDirectoryHandle.prototype, "removeEntry", () => non("effacer un fichier"));
  // Réseau. Lire (GET, HEAD) : partout où la politique de la page le permet. Envoyer : seulement ces adresses, qui ne modifient aucune donnée
  const ENVOIS = /^https:\/\/(firestore\.googleapis\.com\/google\.firestore\.v1\.Firestore\/Listen\/|identitytoolkit\.googleapis\.com\/v1\/accounts:(lookup|signInWithIdp|createAuthUri)(\?|$)|securetoken\.googleapis\.com\/v1\/token(\?|$)|api\.vndb\.org\/kana\/vn$)/;
  const adresse = (u, m = "GET") => { const s = new URL(String((u && u.url) || u), g.location.href).href, lit = /^(GET|HEAD)$/i.test(m); if (/^(blob|data):/.test(s)) return; if (/firestore|firebasestorage|firebaseio|firebaseinstallations/.test(new URL(s).hostname) && !ENVOIS.test(s)) non("Firebase hors lecture"); if (!lit && !ENVOIS.test(s)) non("envoi vers " + new URL(s).hostname); };
  envelopper(g, "fetch", (u, o) => adresse(u, (o && o.method) || (u && u.method) || "GET")); if (g.XMLHttpRequest) envelopper(g.XMLHttpRequest.prototype, "open", (m, u) => adresse(u, m)); if (g.Navigator) envelopper(g.Navigator.prototype, "sendBeacon", u => adresse(u, "POST"));
  for (const n of ["WebSocket", "WebTransport", "RTCPeerConnection"]) if (g[n]) Object.defineProperty(g, n, { value: function () { non(n); }, writable: false, configurable: false });
  if (g.HTMLFormElement) { envelopper(g.HTMLFormElement.prototype, "submit", () => non("envoi de formulaire")); }
})();
