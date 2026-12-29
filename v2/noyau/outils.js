/* Petits outils purs, communs à tous les médias. Aucune heure lue ici : le temps vient toujours de `C.t` (testable, et une seule heure par calcul). */
export const JOUR = 864e5;
export const sansAccent = t => String(t ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** « L'Été » -> « l ete » : recherche par mots */
export const plat = t => sansAccent(t).replace(/[^a-z0-9]+/g, " ").trim();
const normes = new Map();
/** Titre de jeu collé, comme les identifiants « t:… » de la v1. Ne pas changer : ce sont ses clés enregistrées */
export const norm = t => {
  let n = normes.get(t);
  if (n === undefined) normes.set(t, n = (t || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\(steam\)|™|®|©/g, "").replace(/[^a-z0-9]+/g, ""));
  return n;
};
/** Champs réellement renseignés : une valeur absente n'efface pas celle de la liste importée */
export const net = e => Object.fromEntries(Object.entries(e || {}).filter(([, v]) => v !== undefined));
/** Jour UTC, comme les séries, films, mangas et livres de la v1 */
export const jourUTC = (t, avant = 0) => new Date(t - avant * JOUR).toISOString().slice(0, 10);
/** Jour local, comme les jeux de la v1 */
export const jourLocal = (t, plus = 0) => new Date(t + plus * JOUR).toLocaleDateString("sv-SE");
export const dec = (n, k = 1) => Number(n).toFixed(k).replace(".", ",");
/** Note retenue pour trier et afficher : prévue si elle existe, sinon celle du public */
export const pour = x => (x.pv ? x.pv.prevu : (x.k && x.k.c) || 0);
/** Groupe non vide d'un écran */
export const partie = (cle, titre, l, plus = {}) => ({ cle, titre, l, ...plus });
export const nonVides = l => l.filter(p => p.l.length);
