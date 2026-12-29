/* Ses captures en grand, déjà gardées par l'appli actuelle sur cet appareil (« pioche.copies ») : LUES ici, jamais modifiées. La base n'est ouverte que si elle existe déjà ; aucun dossier n'est demandé. */
let base = null; const ouvrir = () => base || (base = (async () => {   // une seule ouverture, partagée par ceux qui attendent
  try { if (!indexedDB.databases || !(await indexedDB.databases()).some(b => b.name === "pioche.copies")) return null;
    return await new Promise(ok => { const r = indexedDB.open("pioche.copies"); r.onupgradeneeded = () => r.transaction.abort(); /* elle vient de disparaître : ne pas la recréer */ r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); base = null; }; ok(r.result); }; r.onerror = r.onblocked = () => ok(null); }); } catch { return null; }
})());
const lireDans = f => ouvrir().then(b => b && b.objectStoreNames.contains("img") ? new Promise(ok => { try { const q = f(b.transaction("img", "readonly").objectStore("img")); q.onsuccess = () => ok(q.result); q.onerror = () => ok(null); } catch { ok(null); } }) : null);
export const lire = id => lireDans(s => s.get(id));
export const liste = () => lireDans(s => s.getAllKeys()).then(l => l || []);
