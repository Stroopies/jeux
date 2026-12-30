/* En développement et Captures (18+ seulement) : fonctions de la v1 (copies exactes) + ce que l'écran demande. Lecture seule.
   Règle absolue : en plus des titres écartés par le robot (`exclus`), la règle est rejouée ici sur tout, ses propres ajouts compris. */
import * as V from "./dev_v1.js"; import * as K from "./captures_v1.js"; import { evoqueMineurs } from "../noyau/regles.js";
const interdit = x => evoqueMineurs([...(x.k.g || []), ...(x.k.gi || []), ...(x.k.tags || [])], [x.titre, x.k.t, x.e.t, x.k.r].filter(Boolean).join(" "));

/** B = { cat, etat, robot } ; j = les jeux (medias/jeux.js), ou null */
export function creerDev(B, j) {
  const infoDe = id => (j ? j.infoDe(id) : null), estAJouer = id => { const i = infoDe(id) || {}; return i.statut === "envie" || !!i.rejouer && i.statut === "fini" || i.statut === "attendu" && j.estSorti(j.infosAttendu(id)); };
  let refuses = 0; const xs = V.fusion(B.cat || [], B.etat || {}, B.robot).filter(x => { const non = interdit(x); if (non) refuses++; return !non; });
  for (const x of xs) {   // `jumeler` de la v1 : même jeu sur Steam, une seule note
    const id = x.k.st ? "s" + x.k.st : null; x.j = null; if (!id || !j) continue; const i = infoDe(id);
    if (!i && !j.B.parId.has(id) || !x.sur && V.plat(j.titreDe(id)) !== V.plat(x.titre) || j.mondeId(id) !== "18") continue;
    x.j = id; if (i && typeof i.note === "number") x.n = i.note; const t = j.titreDe(id); if (t !== id && V.plat(t) !== V.plat(x.titre)) { x.autre = x.titre; x.titre = t; }
  }
  const par = new Map(xs.map(x => [x.id, x])), cr = V.suivisCr(B.etat || {}), parNom = (a, b) => a.titre.localeCompare(b.titre, "fr"), parMaj = (a, b) => (b.maj || "").localeCompare(a.maj || ""), page = (nom, u) => (V.lienSur(u) ? [[nom, u]] : []);
  const liens = x => { const i = x.k.i || V.cleItch(x.e.url), pa = x.k.pa || x.e.pa; return [...(i ? page("itch.io", `https://${i.split("/")[0]}.itch.io/${i.split("/")[1]}`) : []), ...(pa ? page("Patreon", `https://www.patreon.com/${encodeURIComponent(pa)}`) : []), ...(x.k.st ? page(x.bientotSteam ? "Steam (à venir)" : "Steam", `https://store.steampowered.com/app/${+x.k.st}/`) : []), ...(x.id.startsWith("v:") ? page("VNDB", `https://vndb.org/${x.id.slice(2)}`) : []), ...(!i && x.e.url && !/patreon\.com/.test(x.e.url) ? page("Page", x.e.url) : [])]; };
  const carte = x => ({ media: "dev", monde: "18", id: x.id, titre: x.titre, autre: x.autre || null, createur: x.cr, image: V.lienSur(x.k.img), maNote: x.n, suivi: x.e.s === "suivi", ecarte: x.e.s === "non", aJouer: !!x.e.aj || !!x.j && estAJouer(x.j), steam: x.j, surSteam: !!x.k.st, bientotSteam: !!x.bientotSteam,
    jouee: x.e.vj || null, joueeLe: x.e.vjd || null, actuelle: x.v ? V.vTxt(x.v[0]) : null, actuelleLe: x.v ? x.v[1] || null : null, maj: x.maj, neuf: x.neuf, fini: !!x.k.fini, arret: !!x.k.arret, genres: [...new Set([...(x.k.gi || []), ...(x.k.g || [])].map(g => V.GENRES[g] || g))], resume: x.k.r || "", vndb: x.k.n && x.k.v >= 5 ? { note: x.k.n, votes: x.k.v } : null, rang: x.k.p || null, sortie: x.k.d || null, plateformes: x.k.pf || [], lien: x.e.url || null, liens: liens(x) });
  /** Suivis, dans les parties et l'ordre de la v1 */
  function suivis(q = "") {
    const nq = V.plat(q), ok = x => !nq || [x.titre, x.autre, x.cr].some(t => V.plat(t).includes(nq)), s = xs.filter(x => x.e.s === "suivi" && ok(x)), autres = xs.filter(x => !x.e.s && x.k.id && ok(x) && V.clesCr(x).some(c => cr.has(c))).sort(parMaj);
    return [["neufs", "Du nouveau à tester", s.filter(x => x.neuf).sort(parMaj)], ["joues", "À jour", s.filter(x => !x.neuf && (x.e.vj || x.e.vjd)).sort(parNom)], ["jamais", "Pas encore joués", s.filter(x => !x.neuf && !x.e.vj && !x.e.vjd).sort(parNom)], ["trouves", "Dans le catalogue", nq ? xs.filter(x => !x.e.s && x.k.id && ok(x) && !autres.includes(x)).slice(0, 12) : []],
      ["autres", "Autres jeux de tes créateurs", autres.slice(0, 24)], ["notes", "Notés, pas suivis", xs.filter(x => x.e.n != null && x.e.s !== "suivi" && ok(x)).sort((a, b) => b.e.n - a.e.n)], ["non", "Pas pour moi", xs.filter(x => x.e.s === "non" && ok(x)).sort(parNom)]].map(([cle, titre, l]) => ({ cle, titre, ids: l.map(x => x.id) }));
  }
  const createurs = () => V.createurs(xs).map(c => ({ nom: c.nom, patreon: c.pa, votes: c.votes, maj: c.maj, suivi: [...c.cles].some(k => cr.has(k)), jeux: V.jeuxDe(xs, c.cles).map(x => x.id) }));
  const deCreateur = id => { const x = par.get(id); return x && x.cr ? { nom: x.cr, ids: V.jeuxDe(xs, new Set(V.clesCr(x))).map(y => y.id), suivi: V.clesCr(x).some(k => cr.has(k)) } : null; };
  const aJouer = () => V.aJouer(xs.filter(x => x.e.s !== "non" && (x.e.aj || x.e.s === "suivi"))).filter(x => !x.j || !estAJouer(x.j)).map(x => x.id);   // `pourPile` de la v1 : un jeu déjà « à jouer » côté Steam n'a qu'une carte
  return { aJouer, xs, par, carte, suivis, createurs, deCreateur, refuses, selection: (vue, tri, f) => V.selection(xs, vue, tri, f).map(x => x.id), estAJouer };
}

/** etat = documents captures_etat */
export function creerCaptures(etat, dev, j) {
  const canon = K.canon(dev.xs), par = K.parJeu(etat, dev.xs), out = new Map();
  for (const x of dev.xs) if (K.joue(x)) out.set(x.j || x.id, { id: x.j || x.id, dev: x.id, titre: x.j ? j.titreDe(x.j) : x.titre, autre: x.autre || (x.j ? x.titre : ""), n: x.n, image: x.k.img || null });
  if (j) { const ajoute = (id, n) => { if (j.mondeId(id) === "18") out.set(id, { id, dev: (out.get(id) || {}).dev || null, titre: j.titreDe(id), autre: (out.get(id) || {}).autre || "", n: n ?? null }); };
    for (const p of j.notes) ajoute(p.id, p.note); for (const id of j.siens) { const i = j.infoDe(id) || {}; if (["encours", "pause", "fini"].includes(i.statut)) ajoute(id, i.note ?? null); } }
  for (const e of K.ajoutes(etat)) { const id = canon.get(e.id) || e.id; if (!out.has(id) && !evoqueMineurs([], e.titre)) out.set(id, { id, dev: null, titre: e.titre, autre: "", n: e.n ?? null, perso: true, image: e.img || null }); }
  const jeux = K.trier([...out.values()]).map(x => ({ ...x, captures: (par.get(x.id) || []).map(c => ({ id: c.id, legende: c.t || "", date: c.d || null, anime: !!c.gif, video: !!c.vid, une: !!c.une, morceaux: c.p || 1, octets: c.z || null })) }));
  return { jeux, place: K.place(etat), nombre: jeux.reduce((s, x) => s + x.captures.length, 0) };
}
