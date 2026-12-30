/* L'écran « Goûts » et le test d'envie, d'après la v1 (gouts.js, renderGouts, test d'envie). Sert à comprendre : n'entre jamais dans une note prévue. */
import { Scoring as Sc } from "../noyau/score.js"; import * as Th from "./themes_v1.js";
export const themes = Th.themes;
export const PROFILS = { jeux: ["jeux", "normal"], jeux18: ["jeux", "18"], sfa: [["series", "films", "animes"], "normal"], mangas: [["mangas"], "normal"], mangas18: [["mangas"], "18"], livres: [["livres"], "normal"], bd: [["bd"], "normal"] };
const puce = o => ({ cle: o.cle || o.tag, tag: o.tag, gout: o.gout, nombre: o.jeux.length, envies: (o.envies || []).length, moyenne: o.moyenne, f: o.f, fiable: (p => Math.round(100 * p / (p + 4)) / 100)(o.poids ?? o.jeux.length) });   // fiable : la part de ses propres notes dans l'écart, face aux 4 titres neutres ajoutés au calcul
const portrait = (fam, nb) => { const pic = s => fam.map(f => { const l = f.l.filter(x => nb(x) >= 5); return s > 0 ? l[0] : l[l.length - 1]; }).filter(x => x && x.gout * s >= 0.1).map(puce); return { plus: pic(1), moins: pic(-1) }; };

export function goutsJeux(j, monde, taxo) {
  const notes = j.notes.filter(n => j.mondeId(n.id) === monde), envies = j.envies.filter(e => j.mondeId(e.id) === monde), de = new Map((taxo.familles || []).flatMap(f => f.tags.map(t => [t, f.cle])));
  const l = Sc.goutsParTag(notes, envies).filter(x => x.jeux.length + x.envies.length >= 3).sort((x, y) => y.gout - x.gout), fam = (taxo.familles || []).filter(f => !["divers", "adulte"].includes(f.cle)).map(f => ({ cle: f.cle, nom: f.nom, icone: f.icone, l: l.filter(x => (de.get(x.tag) || "divers") === f.cle) })).filter(f => f.l.length);
  return { nombre: notes.length, envies: envies.length, familles: fam.map(f => ({ ...f, l: f.l.map(puce) })), ...portrait(fam.filter(f => f.cle !== "social"), x => x.jeux.length + x.envies.length / 2), l };
}
export function goutsMedias(sources, familles = Th.FAMILLES) {
  const r = Th.calculer(sources), fam = Object.entries(familles).map(([cle, [icone, nom]]) => ({ cle, nom, icone, l: r.l.filter(o => o.f === cle) })).filter(f => f.l.length);
  return { nombre: r.nb, envies: 0, familles: fam.map(f => ({ ...f, l: f.l.map(puce) })), ...portrait(fam.filter(f => f.cle !== "auteur"), x => x.jeux.length), l: r.l };
}
/** Toutes les étiquettes de MangaBaka, dans ses familles. Le contenu sexuel est à part : `repliee`, montré seulement si on le demande */
export function goutsEtiquettes(xs, t, sexe) {
  const r = Th.calculerTags(xs, t), noms = [...new Set(r.l.map(o => o.f))].sort((a, b) => (Object.keys(Th.TAGS).indexOf(a) + 1 || 99) - (Object.keys(Th.TAGS).indexOf(b) + 1 || 99));
  const fam = noms.map(cle => { const l = r.l.filter(o => o.f === cle), caché = cle === Th.SEXE && !sexe; return { cle, nom: (Th.TAGS[cle] || [])[1] || (cle === Th.SEXE ? "Contenu sexuel" : cle), icone: (Th.TAGS[cle] || ["•"])[0], l: caché ? [] : l.map(puce), repliee: cle === Th.SEXE ? l.length : 0 }; });
  return { nombre: r.nb, envies: 0, familles: fam, plus: [], moins: [], l: r.l };
}
/** Test d'envie : à l'aveugle, jamais de note prévue ni de raison */
export function testEnvie(j, monde) {
  const t = j.test || { ids: [], n: {}, ordre: [] }, ici = id => j.mondeId(id) === monde, reste = t.ids.filter(id => t.n[id] == null && j.B.parId.has(id) && ici(id));
  return { commence: !!j.test, notes: Object.entries(t.n).filter(([id, v]) => v > 0 && ici(id)).length, faits: Object.keys(t.n).filter(ici).length, total: t.ids.filter(ici).length, restants: reste };
}
/** Trente de plus (surtout en haut de la liste), ou cent pour commencer */
export function tirer(j, monde, plus, hasard = Math.random) {
  const vus = new Set((j.test || { ids: [] }).ids), l = j.R[monde].res.filter(x => !j.infoDe(x.g.id) && !j.estExclu(x.g) && !vus.has(x.g.id) && (!plus || !x.g.repere)); return Sc[plus ? "tirerHaut" : "tirerTest"](l, plus ? 30 : 100, hasard);
}
