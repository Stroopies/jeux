/* État de l'utilisateur, tel que la v1 l'enregistre. LECTURE SEULE : rien ici n'écrit une clé `pioche.*` ni un document Firestore.
   Clés lues : pioche.v1 = { jeux, reglages, vus, migre }, pioche.base = ses notes importées, pioche.attente = ce que la v1 n'a pas encore envoyé, pioche.nuage = déjà connecté. */
/** Pour chaque jeu, la modification la plus récente gagne (une suppression est une modification) ; les réglages, en bloc. Copie de nuage.js v1 */
export function fusionner(a, b) {
  const jeux = { ...(a?.jeux || {}) };
  for (const [id, e] of Object.entries(b?.jeux || {})) if (!jeux[id] || (e?.maj || 0) > (jeux[id].maj || 0)) jeux[id] = e;
  const ra = a?.reglages || {}, rb = b?.reglages || {};
  return { jeux, reglages: (rb.maj || 0) > (ra.maj || 0) ? rb : Object.keys(ra).length ? ra : rb, vus: a?.vus ?? null };
}
const lire = (s, cle) => { try { return JSON.parse(s.getItem(cle)); } catch { return null; } };
export function lireLocal(stockage = globalThis.localStorage) {
  if (!stockage) return { etat: { jeux: {}, reglages: {}, vus: null }, base: [], attente: {}, connecte: false };
  const e = lire(stockage, "pioche.v1") || {}, b = lire(stockage, "pioche.base"); let connecte = false; try { connecte = !!stockage.getItem("pioche.nuage"); } catch { /* stockage refusé */ }
  return { etat: { jeux: e.jeux || {}, reglages: e.reglages || {}, vus: e.vus || null }, base: Array.isArray(b) ? b : [], attente: lire(stockage, "pioche.attente") || {}, connecte };
}
