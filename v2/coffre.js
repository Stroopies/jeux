/* Copie locale des données reçues : base IndexedDB « dig2 », à part de celles de la v1. Privée, sur l'appareil. Une panne ne bloque jamais l'appli. */
let base = null;
const ouvrir = () => base || (base = new Promise(ok => { let r; try { r = indexedDB.open("dig2", 1); } catch { return ok(null); } r.onupgradeneeded = () => r.result.createObjectStore("docs"); r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); base = null; }; ok(r.result); }; r.onerror = r.onblocked = () => ok(null); }));
const faire = async (mode, f, defaut) => { const b = await ouvrir(); if (!b) return defaut; return new Promise(ok => { try { const t = b.transaction("docs", mode), q = f(t.objectStore("docs")); t.oncomplete = () => ok(q.result ?? defaut); t.onerror = t.onabort = () => ok(defaut); } catch { ok(defaut); } }); };
export const lire = cle => faire("readonly", s => s.get(cle), null);
export const cles = () => faire("readonly", s => s.getAllKeys(), []);
export const garder = (cle, v) => faire("readwrite", s => s.put(v, cle), null);
export const vider = () => faire("readwrite", s => s.clear(), null);
