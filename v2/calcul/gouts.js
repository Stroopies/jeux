/* Note prévue des séries, animés, films, mangas, livres et BD : port sans interface de `Gouts` (series.js v1), mêmes profils.
   - séries + animés + films : un seul profil, appris de toutes ces notes ; - mangas, livres, BD : chacun le sien, avec ces notes en plus ; - mangas 18+ : leurs seules notes. */
import { Scoring as Sc } from "../noyau/score.js";
const COMMUNS = ["serie", "anime", "film"], VIDES = new Set("television series shows show about set in the of on by and a based works american fiction with programs film films to from for an culture york city state related united states".split(" "));
const vu = x => x.s === "fini" || x.lu, note = x => vu(x) && x.n != null && x.k && x.k.c;
const memo = new WeakMap();
const mots = th => [...new Set(th.filter(t => t[0] !== "@").join(" ").replace(/\d{4}s?/g, " ").split(/[^a-zà-ÿ-]+/).filter(m => m.length > 2 && !VIDES.has(m)))].map(m => "·" + m);
export function etiquettes(k) { const s = k.th || (k.th = []); let e = memo.get(s); if (!e) { const th = s.map(t => t.toLowerCase()); memo.set(s, e = [...th, ...mots(th)]); } return e; }

export function apprendre(listes) {
  const tous = Object.entries(listes).flatMap(([m, l]) => l.map(x => ({ m, x }))), d = tous.filter(o => note(o.x));
  if (d.filter(o => (o.x.k.th || []).length).length < 20) return null;
  const m = Sc.apprendre(d.map(({ x }) => ({ id: x.id, title: x.titre, note: x.n, tags: etiquettes(x.k) })), [], tous.filter(o => o.x.k && !note(o.x)).map(o => etiquettes(o.x.k)), { egal: true, min: 5 });
  const ref = {}, media = new Map(d.map(o => [o.x.id, o.m]));
  for (const [n, l] of Object.entries(listes)) {
    const c = l.filter(x => vu(x) && x.k && x.k.c).map(x => x.k.ct || x.k.c); if (c.length < 5) continue;
    const moy = c.reduce((s, v) => s + v, 0) / c.length; ref[n] = { moy, ec: Math.sqrt(c.reduce((s, v) => s + (v - moy) ** 2, 0) / c.length) || 1 };
  }
  const g = { N: d.length, m, ref, media }, parId = new Map(d.map(o => [o.x.id, { ...o.x.k, c: o.x.k.ct || o.x.k.c }]));
  m.publics = m.tous.map(t => avis(parId.get(t.id), g, media.get(t.id)) ?? m.base);
  return g;
}
const avis = (k, g, media) => { const f = g.ref[media]; if (!f) return null; const z = (k.c - f.moy) / f.ec; return Math.max(1, g.m.base + Sc.ECART_PUBLIC * Math.max(-2, Math.min(2, z)) + 0.8 * Math.min(0, z + 2)); };
export function prevoir(x, g, media) {
  if (!g || !x.k || !x.k.c) return null;
  const p = avis(x.k, g, media); if (p == null) return null;
  return Sc.melanger(g.m, Sc.apports({ id: x.id, tags: etiquettes(x.k) }, g.m, p), p);
}

/** Profils gardés tant que ni une note ni un catalogue n'a changé. `poser` les listes, puis `predire` un média : ses titres reçoivent `pv`. */
export function creerGouts() {
  const xs = {}, profils = {};
  const cle = l => l.length + ":" + l.reduce((t, x) => t + ((x.k || {}).th || []).length, 0) + ":" + JSON.stringify(l.filter(vu).map(x => [x.id, x.n ?? null, (x.k || {}).ct ?? (x.k || {}).c ?? 0]));
  return {
    poser(media, l) { if (l) xs[media] = l; else delete xs[media]; },
    predire(media) {
      const l = xs[media] || [], noms = media === "manga18" ? [media] : COMMUNS.includes(media) ? COMMUNS : [...COMMUNS, media], dans = noms.filter(n => xs[n]), nom = COMMUNS.includes(media) ? "commun" : media;
      const c = dans.map(n => n + cle(xs[n])).join("|"), p = profils[nom] || (profils[nom] = {});
      if (p.cle !== c) Object.assign(p, { cle: c, g: apprendre(Object.fromEntries(dans.map(n => [n, xs[n]]))) });
      for (const x of l) x.pv = prevoir(x, p.g, media);
      return p.g;
    },
  };
}
/** Le calcul, en clair, pour la fiche et la pile du score : base + apports = goûts ; part × goûts + (1 − part) × public = prévu */
export function expliquer(x, g) {
  const p = x.pv; if (!p || !g) return null;
  const { a } = p, base = g.m.base, tags = i => Sc.communs({ tags: etiquettes(x.k) }, i, g.m).filter(t => t[0] !== "·").slice(0, 4), cites = [...a.plus, ...a.moins].filter(v => Math.abs(v.apport) >= 0.03).sort((v, w) => w.s - v.s);
  const v2 = v => ({ id: g.m.tous[v.i].id, titre: v.title, note: v.note, media: g.media.get(g.m.tous[v.i].id), apport: v.apport, ressemblance: v.s, garde: v.garde, communs: tags(v.i) }), seul = Sc.pilier(a);
  return { prevu: p.prevu, part: p.part, gouts: p.gouts, public: p.public, base, malus: p.malus, test: 0, proche: a.proche && v2(a.proche), cites: cites.map(v2), autres: a.jeux - cites.reduce((s, v) => s + v.apport, 0), pilier: seul ? seul.title : null };
}
