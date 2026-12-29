/* LES DEUX RÈGLES ABSOLUES. Elles s'appliquent dans la couche de données, donc avant tout écran ; aucun réglage ne les change.
   1. Aucun titre 18+ évoquant des personnages mineurs : ni catalogue, ni recherche, ni ses listes, ni l'apprentissage. Ne jamais assouplir.
   2. Les mondes « normal » et « 18 » ne se mélangent jamais. */

// Copie exacte de `evoqueMineurs` (dev.js v1) et de `evoque_mineurs` (fetch_dev.py) ; tests/regles.test.js compare les trois.
const MINEURS = /\b(lolis?|lolicon|shotas?|shotacon|under-?age\w*|minors|teens?|teenage\w*|child(ren)?|kids?|preteens?|schoolgirls?|schoolboys?|kindergart\w*)\b|\b(high|middle|elementary|primary|junior|boarding)[- ]?(high )?school|\b1[0-7][- ]?(years?[- ]old|yo|y\/o)\b/i;
const SCOLAIRE = /\b(schools?|students?|classmates?|pupils?)\b/i;
const ADULTES = /\b(college|universit\w*|campus)\b/i;
const SANS_DANGER = /no (minors|lolis?|child\w*|underage)|(not|isn't) (for|suitable for|intended for) (minors|children|kids|teens)|childhood|(minors|children|kids) (are )?(not|prohibited|forbidden|should)/gi;
const TAGS_CONTRAIRES = /\(non-loli\)$|^(heroine|hero|protagonist) with children$/i;
export function evoqueMineurs(tags, texte) {
  const propre = String(texte || "").replace(SANS_DANGER, " "), noms = tags.filter(t => !TAGS_CONTRAIRES.test(t)).map(t => t.replace(SANS_DANGER, " "));
  if (noms.some(t => MINEURS.test(t)) || MINEURS.test(propre)) return true;
  return [...noms, propre].some(t => SCOLAIRE.test(t)) && ![...tags, texte || ""].some(t => ADULTES.test(t));
}

// Mangas 18+ : le robot juge sur toutes les étiquettes (`evoque_mineurs`, fetch_mangas.py). Ici, on n'a que les principales et un résumé coupé :
// on rejoue ses deux règles directes, pour rattraper ce qui viendrait d'ailleurs (état enregistré, fiche gardée). Le milieu scolaire reste au robot, seul à voir « université ».
const MANGA_TAGS = /\b(lolis?|lolicon|shotas?|shotacon|underage|childlike|teenage\w*|teen (pregnancy|cast))\b|^child (female|male) lead|^child protagonist|primarily (child|teen)|child (sexual )?abuse|teenager|^school (girl|boy)|^(high|middle|junior|elementary|boarding) school/i;
const MANGA_TEXTE = /\b1[0-7][- ]years?[- ]old|high ?school(er| girl| boy| student)|school ?girl|middle ?school|underage/i;
export const mangaEvoqueMineurs = x => { const k = x.k || {}; return [...(k.th || []), ...(k.g || [])].some(t => MANGA_TAGS.test(t)) || [x.titre, k.t, k.to].some(t => /\b(lolis?|lolicon|shotas?|shotacon|underage)\b/i.test(t || "")) || MANGA_TEXTE.test(k.r || ""); };

export const MONDES = ["normal", "18"];
/** Seuls les jeux et les mangas ont un côté 18+ */
export const AVEC_18 = ["jeux", "mangas"];
export function verifierMonde(media, monde) {
  if (!MONDES.includes(monde)) throw new Error(`monde inconnu : ${monde}`);
  if (monde === "18" && !AVEC_18.includes(media)) throw new Error(`${media} : pas de côté 18+`);
  return monde;
}
/** Dernier contrôle, à la sortie : un titre d'un autre monde est une erreur de programme. On ne montre rien plutôt que de le montrer. */
export function garder(monde, l, mondeDe) {
  for (const x of l) if (mondeDe(x) !== monde) throw new Error("mélange des mondes : écran vidé");
  return l;
}
