/* Le moteur : reçoit les données brutes, rend des listes d'identifiants et des cartes courtes. Aucun réseau, aucun stockage, aucun écran :
   il tourne dans le Worker (travail.js) et, tel quel, dans les tests. Il ne modifie jamais ce qu'il reçoit et n'écrit rien. */
import { creerJeux, FICHIERS } from "../medias/jeux.js";
import { Series, Animes, creerSeries, aReprendre } from "../medias/series.js";
import { Films } from "../medias/films.js";
import { Mangas, Mangas18, Livres, BD, fusionMangas, fusionLivres, estManga18, estBD, lireFav, venir } from "../medias/lectures.js";
import { creerGouts, expliquer } from "./gouts.js";
import { jourUTC, jourLocal, pour, dec } from "../noyau/outils.js";
import { verifierMonde, garder, mangaEvoqueMineurs } from "../noyau/regles.js";
import { creerDev, creerCaptures } from "../medias/dev.js";
import { goutsJeux, goutsMedias, goutsEtiquettes, testEnvie, tirer, themes, PROFILS } from "./ecran_gouts.js";
import { fusionner } from "../noyau/etat.js";
import { Scoring as Sc } from "../noyau/score.js";
export { creerSeries };

export const MEDIAS = ["jeux", "series", "films", "animes", "mangas", "livres", "bd"];
const DESC = { series: Series, animes: Animes, films: Films, livres: Livres, bd: BD }, DOC = { series: "serie", animes: "anime", films: "film", mangas: "manga", livres: "livre", bd: "livre" };
const LIB_JEUX = { attendu: "J'attends", envie: "Envie", encours: "En cours", pause: "En pause", fini: "Fini", non: "Pas pour moi" };
const VIDE = () => ({ liste: [], robot: null, etat: {}, cat: [], directs: {}, recu: new Set() });

export function creerMoteur({ maintenant = () => Date.now(), sans18 = false } = {}) {
  const fichiers = {}, brut = { serie: VIDE(), anime: VIDE(), film: VIDE(), manga: VIDE(), livre: VIDE(), dev: VIDE(), captures: VIDE() }, attente = {}, index = {}, noms = {};
  let etat = { jeux: {}, reglages: {}, vus: null }, base = [], surcharge = {}, gouts = creerGouts(), C = null, jeux = null, pret = {}, listes = new Map(), no = 0;
  /** Une seule heure et un seul jeu de réglages pour tout un calcul ; au changement de jour, tout est refait */
  function contexte() {
    const t = maintenant(), jour = jourUTC(t), jl = jourLocal(t);
    if (!C || C.jour !== jour || C.jourLocal !== jl) { C = { t, jour, jourLocal: jl, sans18, reg: { ...(etat.reglages || {}), ...surcharge } }; jeux = null; pret = {}; }
    return C;
  }
  const perimer = (...quoi) => { if (!quoi.length) { C = null; jeux = null; pret = {}; } for (const q of quoi) q === "jeux" ? jeux = null : pret = {}; listes.clear(); };

  // ---------- entrées ----------
  const entrees = {
    fichier(nom, json) { fichiers[nom] = json; if (nom !== "descriptions" && nom !== "affiches") perimer("jeux"); },
    etat(e) { etat = fusionner(etat, e); if (e && e.vus !== undefined) etat.vus = e.vus; perimer(); },
    base(b) { base = b || []; perimer("jeux"); },
    /** ses choix d'affichage pas encore enregistrables (lot en lecture seule) : posés par-dessus les siens */
    reglages(r) { surcharge = { ...surcharge, ...r }; perimer(); },
    /** quoi : liste | robot | etat | catalogue | directs */
    nuage(doc, quoi, v) { const D = brut[doc]; if (quoi === "liste") D.liste = (v && v.titres) || []; if (quoi === "robot") D.robot = v; if (quoi === "etat") D.etat = (v && v.series) || {}; if (quoi === "catalogue") D.cat = v || []; if (quoi === "directs") D.directs = v || {}; D.recu.add(quoi); perimer("medias"); },
    /** modifications faites hors ligne avec la v1, pas encore reçues par le nuage : montrées, jamais envoyées ni effacées d'ici */
    attente(o) { for (const k of Object.keys(attente)) delete attente[k]; Object.assign(attente, o || {}); perimer("medias"); },
    index(cle, l, alt) { if (l) index[cle] = l; if (alt) noms[cle] = alt; },
    oublier() { for (const k of Object.keys(brut)) brut[k] = VIDE(); for (const o of [attente, index, noms]) for (const k of Object.keys(o)) delete o[k]; etat = { jeux: {}, reglages: {}, vus: null }; base = []; surcharge = {}; gouts = creerGouts(); perimer(); },
  };

  // ---------- préparation d'un média ----------
  const J = () => { contexte(); return jeux || (jeux = creerJeux(fichiers, etat, base, C, new Map(((fichiers.adultes_descriptions || {}).textes) || []))); };
  function avecAttente(doc) { // la modification la plus récente gagne, comme dans attente.js
    const s = { ...brut[doc].etat }; for (const [id, { v, maj }] of Object.entries(attente[doc] || {})) { if (s[id] && (s[id].maj || 0) > maj) continue; if (v) s[id] = v; else delete s[id]; } return s;
  }
  const pretD = doc => !!brut[doc].robot && brut[doc].cat.length > 0;
  function M(media, monde = "normal") {
    contexte(); const doc = DOC[media], cle = media === "mangas" ? (monde === "18" ? "manga18" : "manga") : DESC[media].cle;
    if (!pretD(doc)) return null;
    if (!pret[doc]) {
      const D = { ...brut[doc], etat: avecAttente(doc) }; if (doc === "anime" && pretD("serie") && brut.serie.recu.has("etat") && brut.anime.recu.has("etat")) { const S = M("series"), a = new Map(Animes.fusion(D, C).map(x => [x.id, x])); Object.assign(D.etat, aReprendre(avecAttente("serie"), new Set(S.par.keys()), D.etat, a)); }
      const tous = doc === "manga" ? fusionMangas(D).filter(x => !(estManga18(x) && mangaEvoqueMineurs(x))) : doc === "livre" ? fusionLivres(D, C) : (doc === "serie" ? Series : doc === "anime" ? Animes : Films).fusion(D, C);
      // Sans le catalogue 18+ (contenu 18+ éteint, ou pas encore arrivé), un manga sans fiche peut en venir : on ne le montre pas plutôt que de se tromper de côté
      if (doc === "manga" && (sans18 || !D.cat.some(k => k.x))) { const la = new Set(D.cat.map(k => k.id)), dou = new Set(((D.robot || {}).fiches || []).filter(f => f.id && f.confiance !== "doute" && !la.has(f.id)).map(f => "c:" + f.cle));   /* un rapprochement douteux ne compte pas : c'est la marque 18+ de sa liste qui décide */ for (let i = tous.length; i--;) { const x = tous[i]; if (sans18 && estManga18(x) || !x.k && (!x.id.startsWith("c:") || dou.has(x.id))) tous.splice(i, 1); } }
      const sorte = (l, d) => ({ xs: l, par: new Map(l.map(x => [x.id, x])), desc: d, robot: D.robot });
      pret[doc] = doc === "manga" ? { manga: sorte(tous.filter(x => !estManga18(x)), Mangas), manga18: sorte(tous.filter(estManga18), Mangas18) } : doc === "livre" ? { livre: sorte(tous.filter(x => !estBD(x)), Livres), bd: sorte(tous.filter(estBD), BD) } : { [cle]: sorte(tous, DESC[media]) };
      for (const [n, D2] of Object.entries(pret[doc])) gouts.poser(n, D2.xs);
    }
    return pret[doc][cle];
  }
  /** La note prévue dépend des autres médias (profil commun) : tous ceux déjà reçus sont préparés d'abord */
  function prete(media, monde) {
    for (const m of ["series", "animes", "films"]) if (pretD(DOC[m])) M(m);
    const D = M(media, monde); if (!D) return null;
    if (!D.predit) { D.g = gouts.predire(D.desc.cle); D.predit = true; } return D;
  }
  function pretJeux(monde) { if (!fichiers.catalogue_games && !fichiers.steam_games) return null; if (!fichiers.adultes_games || !fichiers.taxo) return null; /* sans eux, un jeu 18+ des sorties récentes passerait un instant pour un jeu normal */ if (monde === "18" && !fichiers.adultes_descriptions) return null; return J(); }   // 18+ : pas de liste sans les textes qui permettent d'appliquer la règle

  // ---------- cartes ----------
  const arrondi = n => (n == null ? null : Math.round(n * 10) / 10);
  /** vraie affiche verticale (data/affiches.json, écrit par le robot : fetch_affiches.py). Même version que la bannière, pour que l'image suive ses mises à jour */
  function afficheDe(appid, banniere) {
    const c = appid && ((fichiers.affiches || {}).a || {})[appid], N = "library_600x900.jpg"; if (typeof c !== "string" || !/^=?[\w./-]*$/.test(c)) return null;
    const v = /[?&]t=(\d+)/.exec(banniere || ""); return `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appid}/${c === "=" ? N : c[0] === "=" ? c.slice(1) : /\.\w+$/.test(c) ? c : c + "/" + N}${v ? "?t=" + v[1] : ""}`;
  }
  function carteJeu(y, monde) {
    const g = y.g, i = J().infoDe(g.id) || {}, x = y.score !== undefined ? y : J().R[monde].par.get(g.id) || y, f = y.fini, p = f ? { ...f.est } : x.score != null ? x : g.tags && (g.tags.length || J().R[monde].par.has(g.id)) ? { ...J().R[monde].estimer(g), partiel: true } : null, a = x.a && x.a.proche, ne = J().B.avenir.has(g.id) && !J().estSorti(J().infosAttendu(g.id)), ma = f ? f.note : typeof i.note === "number" ? i.note : null;
    return { media: "jeux", monde, id: g.id, titre: J().titreDe(g.id), image: g.image || i.img || null, affiche: afficheDe(g.appid, g.image || i.img), format: g.pochette ? "libre" : "banniere", secours: g.appid ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/header.jpg` : null, appid: g.appid || null,
      annee: g.year || (g.date ? +g.date.slice(0, 4) : null), date: g.releaseDate || g.date || null, precision: g.p || null, note: p ? arrondi(p.prevu) : null, sorte: p ? (p.partiel ? "goûts" : "prévue") : null, maNote: ma,
      statut: i.statut || null, rejouer: !!i.rejouer, reprendre: !!i.reprendre, attente: ne, verdict: x.verdict || null, raison: x.inconnu ? { type: "inconnu", rang: x.qualite == null ? null : Math.round(x.qualite * 100) } : a ? { type: "comme", titre: a.title, note: a.note, contre: a.apport < 0, pilier: (z => (z ? z.title : null))(Sc.pilier(x.a)) } : null,
      ecart: f ? f.ecart : null, faits: { plateforme: g.platform || null, switch: !!g.aussiSwitch, plateformes: g.plat || null, heures: J().duree(g), heuresJouees: !g.hltb && !!g.dureeMed, steamdb: g.steamdb || null, avis: g.steamdbN || null, metacritic: (g.metacritic || {}).critic || null, taille: Sc.notoriete(g), coop: !!J().estCoop({ tags: [], ...g }), rang: g.rang || null }, neuf: J().nouveaux.has(g.id) };
  }
  function carteK(media, monde, x, D) {
    const k = x.k || {}, d = D.desc, c = { media, monde, id: x.id, titre: x.titre, autre: k.tf || k.to || null, image: k.img ? (/^https:/.test(k.img) ? k.img : (media === "mangas" ? "https://cdn.myanimelist.net/images/manga/" : "https://assets.hardcover.app/") + k.img) : (x.dates || {}).image || null, format: "affiche",
      annee: k.a || null, date: k.d || null, note: x.pv ? arrondi(x.pv.prevu) : k.c ? Math.round(k.c * 100) / 100 : null, sorte: x.pv ? "prévue" : k.c ? "public" : null, maNote: x.n ?? null, statut: x.s || null,
      raison: x.pv && x.pv.a.proche ? { type: "comme", titre: x.pv.a.proche.title, note: x.pv.a.proche.note, contre: x.pv.a.proche.apport < 0, pilier: (z => (z ? z.title : null))(Sc.pilier(x.pv.a)) } : null, genres: k.g || [], doute: x.doute && x.doute.length ? x.doute.map(q => [q.id, q.t, q.a || null]) : null, dec: x.dec || 0, faits: { note: k.n || null, votes: k.v || null, mal: k.mn || null, mb: !!k.src } };
    if (media === "series" || media === "animes") Object.assign(c, { fin: d.finSaison(x, C), suite: (s => s && { type: s.type, saison: s.saison || null, etape: s.etape ? { id: s.etape[0], titre: s.etape[1], film: s.etape[2] === "f", saison: s.etape[3], note: s.etape[6] } : null, reste: s.reste || null, date: s.date || null, texte: s.texte || null })(d.suite(x, C)), rattraper: d.aRattraper(x, C), vu: x.vu ?? null, saisons: d.saisonsSorties(x), mini: !!k.m, film: !!k.fi, langue: k.l || null, origine: k.l === "Japanese" || k.p === "JP" ? "jp" : ["Chinese", "Korean"].includes(k.l) || ["CN", "KR", "TW"].includes(k.p) ? "as" : "occ" });
    else if (media === "films") Object.assign(c, { minutes: k.du || null, pasSorti: !!x.k && !Films.sorti(k, C.jour), enFrance: !!k.df, langue: k.l || null });
    else Object.assign(c, { type: k.ty || null, lu: x.ch ?? null, dernier: d.dernier(x), retard: d.retard(x), rattraper: d.aRattraper(x), etat: k.et || null, sortie: k.de || null, ...(media === "mangas" ? { animePlanet: k.ap || null, ...(monde === "18" ? { favoris: lireFav(x.hl), relire: !!x.rl, liens: x.ln || {} } : {}) } : { venir: venir(k, C), auteurs: [...new Set((k.th || []).filter(t => t[0] === "@").map(t => t.slice(1)))].slice(0, 3) }) });
    return c;
  }
  const mondeK = media => x => (media === "mangas" && estManga18(x) ? "18" : "normal");

  // ---------- sorties ----------
  /** q = { media, monde, lieu: explorer | suivi | mes | favoris, vue, choix, filtres, tri, vus } ; voir README */
  function liste(q) {
    const { media, monde = "normal", lieu = "explorer", vue = "populaires", choix, filtres = {}, tri = "", vus = false, reglages = null, theme = null } = q;
    if (!MEDIAS.includes(media)) throw new Error(`média inconnu : ${media}`); verifierMonde(media, monde);
    let parties, deja = 0, comptes = null, D = null, mondeDe, rendre;
    if (media === "jeux") {
      const j = pretJeux(monde); if (!j) return { pret: false };
      if (lieu === "explorer") { if (!j.vues[vue]) throw new Error(`vue inconnue : ${vue}`); parties = j.vues[vue](monde, filtres, vue === "avenir" ? choix : tri); }
      else if (lieu === "suivi") { const s = j.suivi(monde); parties = [["sortis", "Tu les attendais, ils sont sortis", s.sortis], ["reprendre", "En cours et à reprendre", s.reprendre], ["bientot", "Tu les attends, ils sortent bientôt", s.bientot]].map(([cle, titre, l]) => ({ cle, titre, l })); }
      else if (lieu === "mes") { const m = j.mes(monde, filtres, tri || "note"); comptes = Object.fromEntries(Object.entries(m).map(([k, l]) => [k, l.length])); parties = [{ cle: vue, titre: "", l: m[vue] || [] }]; }
      else throw new Error(`lieu inconnu : ${lieu}`);
      parties = parties.map(p => ({ ...p, l: p.l.map(j.enX(monde)) })); mondeDe = y => j.mondeDe(y.g); rendre = y => carteJeu(y, monde);
    } else {
      D = prete(media, monde); if (!D) return { pret: false }; const d = D.desc, Cq = reglages ? { ...C, reg: { ...C.reg, ...reglages } } : C;   // période, genres masqués… de cette vue seulement
      if (lieu === "explorer") { if (!["populaires", "meilleurs", ...(media === "films" ? ["avenir"] : [])].includes(vue)) throw new Error(`vue inconnue : ${vue}`); ({ parties, deja } = d.explorer(D, Cq, { vue, filtres, vus })); }
      else if (lieu === "suivi") parties = d.suivi(D, C);
      else if (lieu === "mes") { const m = d.mes(D, C); comptes = Object.fromEntries(Object.entries(m).map(([k, l]) => [k, l.length])); parties = [{ cle: vue, titre: "", l: m[vue] || [] }]; }
      else if (lieu === "favoris" && monde === "18" && d.favoris) parties = d.favoris(D);
      else throw new Error(`lieu inconnu : ${lieu}`);
      if (theme) parties = parties.map(p => ({ ...p, l: p.l.filter(x => x.k && themes(x.k).includes(theme)) }));
      mondeDe = mondeK(media); rendre = x => carteK(media, monde, x, D);
    }
    const plat = parties.flatMap(p => garder(monde, p.l, mondeDe)); if (q.compter) return { pret: true, total: plat.length }; const id = ++no; listes.set(id, { plat, rendre }); if (listes.size > 12) listes.delete(listes.keys().next().value);
    return { pret: true, no: id, media, monde, total: plat.length, deja, comptes, parties: parties.map(p => ({ cle: p.cle, titre: p.titre, jour: p.jour || null, nombre: p.l.length })), ids: plat.map(x => (x.g ? x.g.id : x.id)), notes: media === "jeux" ? J().R[monde].notes : D.g ? D.g.N : 0 };
  }
  /** combien de titres dans chacune de ces listes ; null = pas encore prête */
  const nombres = l => l.map(q => { const o = liste({ ...q, compter: true }); return o.pret ? o.total : null; });
  /** Cartes d'une liste déjà demandée ; null = liste oubliée (données changées) : la redemander */
  const cartes = (n, de = 0, a = 60) => { const l = listes.get(n); return l ? l.plat.slice(de, a).map(l.rendre) : null; };

  /** titres du même média, jamais vus ni gardés, qui partagent le plus d'étiquettes avec celui-ci (une étiquette rare compte plus) */
  function voisins(media, id, monde = "normal", n = 9) {
    verifierMonde(media, monde); const o = trouver(media, monde, id); if (!o) return null; const jx = media === "jeux", D = o.D, de = jx ? y => y.g.tags || [] : x => [...themes(x.k), ...(x.k.g || [])].filter(t => t[0] !== "@");
    const ici = jx ? o.y : o.x, T = new Set(jx || ici.k ? de(ici) : []); if (!T.size) return [];
    const dejaVu = jx ? y => { const i = o.j.infoDe(y.g.id); return !!i && !!i.statut || y.score == null || o.j.estExclu(y.g); } : x => !x.k || !!x.s || x.n != null || monde === "18" && mangaEvoqueMineurs(x);
    const base = (jx ? o.j.R[monde].res : D.xs).filter(y => (jx ? y.g.id : y.id) !== id && !dejaVu(y)), df = new Map(); for (const y of base) for (const t of new Set(de(y))) df.set(t, (df.get(t) || 0) + 1);
    const poids = t => Math.log((base.length + 1) / ((df.get(t) || 0) + 1)) ** 2, note = y => (jx ? y.score : pour(y)) || 0, L = []; for (const y of base) { let c = 0, k = 0, u = 0; for (const t of new Set(de(y))) { const p = poids(t); u += p; if (T.has(t)) { c += p; k++; } } if (k > 1) L.push([y, c / Math.sqrt(u || 1)]); }
    const l = L.sort((a, b) => b[1] - a[1] || note(b[0]) - note(a[0])).slice(0, n).map(a => a[0]); return garder(monde, l, jx ? y => o.j.mondeDe(y.g) : mondeK(media)).map(y => jx ? carteJeu(y, monde) : carteK(media, monde, y, D));
  }
  function trouver(media, monde, id) {
    if (media === "jeux") { const j = pretJeux(monde); if (!j) return null; const g = j.objet(id); if (!g.title && !j.infoDe(id) || j.mondeDe(g) !== monde) return null; return { y: j.enX(monde)({ ...g, id }), j }; }
    const D = prete(media, monde), x = D && D.par.get(id); return x ? { x, D } : null;
  }
  function fiche(media, id, monde = "normal") {
    verifierMonde(media, monde); const o = trouver(media, monde, id); if (!o) return null;
    if (media === "jeux") {
      const { y, j } = o, g = y.g, carte = carteJeu(y, monde), i = j.infoDe(id) || {}, r = j.R[monde], ecrit = typeof i.note === "number" && i.statut === "fini", e = !ecrit && y.score != null ? y : (g.tags || []).length ? r.estimer(g) : null;
      const parTitre = new Map(j.notes.filter(p => j.mondeId(p.id) === monde).map(p => [p.title, p.id])), v2 = v => ({ id: parTitre.get(v.title) || null, titre: v.title, note: v.note, media: "jeux", apport: v.apport, ressemblance: v.s, garde: v.garde, communs: r.communs(g, v.i) }), cites = e && [...e.a.plus, ...e.a.moins].filter(v => Math.abs(v.apport) >= 0.03).sort((v, w) => w.s - v.s);
      return { ...carte, resume: g.r || g.resume || texte(g.appid), etiquettes: (g.tags || []).slice(0, 12), editions: g.editions || [], genre: j.genreDe({ g: { tags: [], ...g } }), article: g.article || null, sansTaNote: ecrit,
        calcul: e ? { prevu: e.prevu, part: e.part, gouts: e.gouts, public: e.public, base: y.base ?? (r.res[0] || {}).base ?? null, malus: e.malus, test: e.a.test, proche: e.a.proche && v2(e.a.proche), cites: cites.map(v2), autres: e.a.jeux - cites.reduce((s, v) => s + v.apport, 0), pilier: (z => (z ? z.title : null))(Sc.pilier(e.a)) } : null };
    }
    const { x, D } = o, k = x.k || {}, d = D.desc;
    return { ...carteK(media, monde, x, D), resume: k.r || "", resumeEn: k.rl === "en", etiquettes: (k.th || []).filter(t => t[0] !== "@"), createurs: (k.th || []).filter(t => t[0] === "@").map(t => t.slice(1)), langue: k.l || null, pays: k.p || null, chaine: k.ch || null, lien: k.u || null, prochain: (x.dates || {}).prochain || null, calcul: expliquer(x, D.g), publicDe: k.c || null, publicOeuvre: k.ct || null, doute: (x.doute || []).map(c => ({ id: c.id, titre: c.t, annee: c.a, note: c.n })),
      ...(d.restantes && x.k ? { etapes: (r => (k.se || []).map((e, n) => ({ id: e[0], titre: e[1], film: e[2] === "f", saison: e[3], partie: e[4], date: e[5], note: e[6], votes: e[7], image: e[8], episodes: e[9], apart: !!e[10], vue: n <= r && !e[10] })))(d.rangVu(x, C.jour)), saisonsNotees: d.saisonsNotees(k) } : {}), ...(k.su ? { suiteDe: null, suiteId: k.su } : {}), ...(k.tm ? { tomes: k.tm.map(t => ({ numero: t[0], titre: t[1], date: t[2], note: t[3], votes: t[4], lu: x.ch >= t[0] })) } : {}) };
  }
  const textesDe = new Map(), texte = appid => { for (const n of ["descriptions", "adultes_descriptions"]) { const f = fichiers[n]; if (!f) continue; if (!textesDe.has(n) || textesDe.get(n).f !== f) textesDe.set(n, { f, m: new Map(f.textes) }); const t = textesDe.get(n).m.get(appid); if (t) return t; } return ""; };

  function chercher(q, monde = "normal", medias = MEDIAS) {
    const out = {};
    for (const m of medias) {
      if (monde === "18" && !["jeux", "mangas"].includes(m)) continue; verifierMonde(m, monde);
      if (m === "jeux") { const j = pretJeux(monde); if (!j) continue; const r = j.chercher(monde, q), c = l => garder(monde, l, y => j.mondeDe(y.g)).slice(0, 40).map(y => carteJeu(j.enX(monde)(y.g), monde)); out[m] = { miens: c(r.miens), autres: c(r.autres), total: r.autres.length }; continue; }
      const D = prete(m, monde); if (!D) continue; const cle = D.desc.cle, r = D.desc.chercher(D, C, q, index[cle], noms[cle]), c = l => garder(monde, l.filter(x => monde !== "18" || !mangaEvoqueMineurs(x)), mondeK(m)).map(x => ({ ...carteK(m, monde, x, D), trouve: (r.par && r.par.get(x.id)) || null }));
      out[m] = { miens: c(r.miens), autres: c(r.autres), complet: !!index[cle] };
    }
    return out;
  }
  /** Aujourd'hui : côté normal seulement, comme la v1. Aucun nombre, aucun titre du 18+ */
  function accueil(n = 14) {
    const out = { rails: [], sorties: null, suivi: null };
    for (const [m, vue, titre] of [["series", "populaires", "Séries populaires"], ["series", "nouvelles", "Nouvelles séries"], ["films", "populaires", "Films populaires"], ["animes", "populaires", "Animés populaires"], ["mangas", "populaires", "Mangas et webtoons populaires"], ["livres", "populaires", "Livres du moment"]]) {
      const D = prete(m, "normal"); if (D) out.rails.push({ media: m, vue, titre, cartes: garder("normal", D.desc.rail(D, C, vue, n), mondeK(m)).map(x => carteK(m, "normal", x, D)) });
    }
    const j = pretJeux("normal"); if (j) { const c = l => garder("normal", l.map(j.enX("normal")), y => j.mondeDe(y.g)).map(y => carteJeu(y, "normal")), s = j.suivi("normal"), v = j.vues.sorties("normal", {}); out.rails.push({ media: "jeux", vue: "sorties", titre: "Nouveaux jeux", cartes: c(j.accueil()) }); out.sorties = { trouves: c((v.find(p => p.cle === "trouves") || { l: [] }).l), ecartes: j.B.horsAlphabet }; out.suivi = { sortis: c(s.sortis), bientot: c(s.bientot), reprendre: c(s.reprendre) }; }
    out.aRattraper = compteurs().aFaire; return out;
  }
  /** Tout ce qui a un statut ou une note, dans un seul monde : les écrans « Mes titres », « Ce soir », « Noter » travaillent dessus */
  function miens(monde = "normal") {
    const out = [];
    for (const m of MEDIAS) {
      if (monde === "18" && !["jeux", "mangas"].includes(m)) continue; const pris = new Map(), met = (l, groupe) => l.forEach((c, i) => { let o = pris.get(c.id); if (!o) { o = { ...c, groupe, rangs: {} }; pris.set(c.id, o); out.push(o); } o.rangs[groupe] ??= i; });   // rangs : dans quels onglets de la v1 ce titre figure, et à quelle place
      if (m === "jeux") { const j = pretJeux(monde); if (!j) continue; const M_ = j.mes(monde), c = l => garder(monde, l.map(j.enX(monde)), y => j.mondeDe(y.g)).map(y => carteJeu(y, monde)); met(c(M_.cours), "encours"); met(c(M_.finis), "fini"); met(c(M_.avoir), "envie"); met(c(M_.ecartes), "ecarte"); met(c(j.vues.avenir(monde, {}, "moi").flatMap(p => p.l)), "attendu"); continue; }
      const D = prete(m, monde); if (!D) continue; const g = D.desc.mes(D, C), c = l => garder(monde, l || [], mondeK(m)).map(x => carteK(m, monde, x, D));
      met(c(g.cours), "encours"); met(c(g.avoir), "envie"); met(c(g.finis), "fini"); met(c(g.ecartes), "ecarte");
    }
    return out;
  }
  /** Le suivi, réuni pour un média ou pour tous : { cle, titre, ids } + les cartes. Clés : sortis, rattraper, reprendre, cours, pause, bientot, annonces */
  function suivis(media = null, monde = "normal") {
    const out = new Map(), cartes_ = [], vus = new Set(); for (const m of media ? [media] : MEDIAS) {
      if (monde === "18" && !["jeux", "mangas"].includes(m)) continue; const l = liste({ media: m, monde, lieu: "suivi" }); if (!l.pret) continue; const c = cartes(l.no, 0, l.total); let i = 0;
      for (const p of l.parties) { const o = out.get(p.cle) || out.set(p.cle, { cle: p.cle, titre: p.titre, ids: [], medias: [] }).get(p.cle); for (let k = 0; k < p.nombre; k++, i++) { const id = c[i].id; if (!o.ids.some((x, n) => x === id && o.medias[n] === m)) { o.ids.push(id); o.medias.push(m); } if (!vus.has(m + id)) { vus.add(m + id); cartes_.push(c[i]); } } }
      if (m === "jeux") {   // la v1 les montre dans Mes jeux > En cours : en pause sans rappel, ou absents d'« En cours et à reprendre » (étiquette exclue…)
        const j = pretJeux(monde), deja = new Set((out.get("reprendre") || { ids: [] }).ids), reste = j.pile(monde).cours.filter(id => !deja.has(id)), pause = id => { const i = j.infoDe(id) || {}; return i.statut === "pause" && !i.reprendre; };
        for (const [cle, titre, l] of [["cours", "En cours", reste.filter(id => !pause(id))], ["pause", "En pause", reste.filter(pause)]]) if (l.length) { const o = out.get(cle) || out.set(cle, { cle, titre, ids: [], medias: [] }).get(cle); for (const id of l) { o.ids.push(id); o.medias.push(m); if (!vus.has(m + id)) { vus.add(m + id); cartes_.push(carteJeu(j.enX(monde)(j.objet(id)), monde)); } } }
      }
    }
    return { parties: [...out.values()], cartes: cartes_ };
  }
  /** Aujourd'hui et les boîtes : une pépite par jour (parmi les 20 jeux variés les mieux prévus, jamais vus ni gardés), et quatre titres par média. Côté normal seulement */
  function vitrine() {
    const out = { pepites: [], affiches: {} }, neufs = l => l.filter(c => !c.statut && c.maNote == null), jour = Math.floor(Date.parse(contexte().jourLocal) / 864e5);
    for (const m of MEDIAS) {
      const a = liste({ media: m, vue: "meilleurs" }), b = liste({ media: m, vue: "populaires", ...(m === "jeux" ? { filtres: { periode: 60 } } : {}) }); if (!a.pret) continue;
      const A = neufs(cartes(a.no, 0, 40)), B = neufs(cartes(b.no, 0, 24)).filter(c => c.id !== (A[0] || {}).id).sort((x, y) => String(y.date || "").localeCompare(String(x.date || "")));
      out.affiches[m] = [A[0], ...B.slice(0, 3)].filter(Boolean); if (m === "jeux") out.pepites = [...A.filter(c => c.raison && c.raison.type === "comme" && !c.raison.contre), ...A].filter((c, i, l) => l.indexOf(c) === i).slice(0, 20).map((_, i, l) => l[(jour + i) % l.length]);
    }
    return out;
  }
  // ---------- En développement, Captures : 18+ seulement, demandés explicitement ----------
  let D18 = null; const dev18 = () => { const j = pretJeux("18"), b = brut.dev, s = [j, b.cat, b.etat, b.robot, brut.captures.etat, attente.dev]; if (D18 && D18.s.every((v, i) => v === s[i])) return D18; const d = creerDev({ cat: b.cat, robot: b.robot, etat: avecAttente("dev") }, j); return D18 = { s, d, c: null, j }; };
  const recuDev = () => brut.dev.recu.has("etat") || brut.dev.cat.length > 0;
  function enDev({ q = "" } = {}) { if (!recuDev()) return { pret: false }; const { d } = dev18(); return { pret: true, catalogue: brut.dev.cat.length, jeux: d.xs.map(d.carte), suivis: d.suivis(q), createurs: d.createurs(), aJouer: d.aJouer(), refuses: d.refuses }; }
  const devListe = ({ vue, tri = "p", genre = "", sansSteam = false, q = "" }) => dev18().d.selection(vue, tri, { genre, sansSteam, q });
  function captures() { if (!brut.captures.recu.has("etat")) return { pret: false }; const o = dev18(); return { pret: true, ...(o.c || (o.c = creerCaptures(brut.captures.etat, o.d, o.j))) }; }

  /** Tout ce qu'il faut pour préparer un enregistrement (dossier ecriture/, pas activé). Ne modifie rien */
  function _geste(media, id, monde = "normal") {
    contexte(); const reglages = C.reg, dev = recuDev() ? dev18().d : null, commun = { media, id, monde, C, reglages, dev, etatDev: brut.dev.etat };
    if (media === "jeux") { const j = pretJeux(monde); return j && { ...commun, j, R: j.R[monde] }; } if (media === "dev") return { ...commun, x: dev.par.get(id), j: pretJeux("18"), R: (pretJeux("18") || { R: {} }).R["18"] };
    const D = prete(media, monde), x = D && D.par.get(id), doc = DOC[media]; if (!x) return null; const e = avecAttente(doc), retenue = D.desc.retenues ? D.desc.retenues({ ...brut[doc], etat: e }, C.jour)[id] : null; return { ...commun, x, d: D.desc, doc, avant: retenue || e[id] || null };
  }
  // ---------- goûts ----------
  const etiquettes = {};   // toutes les étiquettes des mangas, lues à la demande
  function goutsDe({ profil, filtre = "", brutes = false, sexe = false }) {
    const P = PROFILS[profil]; if (!P) throw new Error("profil inconnu"); const [m, monde] = P;
    if (m === "jeux") { const j = pretJeux(monde); return j && { r: goutsJeux(j, monde, fichiers.taxo || {}), src: [], monde }; }
    const src = m.filter(x => !filtre || x === filtre).map(media => ({ media, D: prete(media, monde) })).filter(o => o.D).map(o => ({ ...o, xs: garder(monde, o.D.xs.filter(x => monde !== "18" || !mangaEvoqueMineurs(x)), mondeK(o.media)) })); if (!src.length) return null;
    const t = etiquettes[monde === "18" ? "manga18" : "manga"]; if (brutes && !t) return { attend: true }; return { r: brutes ? goutsEtiquettes(src[0].xs, t, sexe) : goutsMedias(src.map(s => ({ media: s.media, xs: s.xs }))), src, monde, t: brutes ? t : null };
  }
  function goutsEcran(q) { const o = goutsDe(q); if (!o) return { pret: false }; if (o.attend) return { pret: false, attend: "etiquettes" }; const { l, ...r } = o.r; return { pret: true, ...r }; }
  /** Un goût : ses titres notés, et six titres à découvrir du même thème */
  function gout(q) {
    const o = goutsDe(q), x = o && o.r && o.r.l.find(y => (y.cle || y.tag) === q.cle); if (!x) return null;
    const dans = o.t ? (i => k => (o.t.t[k.id] || []).some(c => c >> 3 === i))(x.i) : k => themes(k).includes(q.cle), idees = o.src.flatMap(s => s.xs.filter(y => !y.s && y.k && y.k.c && s.D.desc.visible(y, s.D, C) && !(y.k.d > C.jour) && dans(y.k)).map(y => ({ y, s, v: y.pv ? y.pv.prevu : y.k.c }))).sort((a, b) => b.v - a.v).slice(0, 6);
    const J_ = o.src.length ? null : pretJeux(o.monde), noms = new Map(J_ ? J_.notes.filter(p => J_.mondeId(p.id) === o.monde).map(p => [p.title + "|" + p.note, [p.id, "jeux"]]) : o.src.flatMap(s => s.xs.filter(y => y.n != null).map(y => [y.titre + "|" + y.n, [y.id, s.media]]))), idDe_ = t => noms.get(t.title + "|" + t.note) || [null, null];
    return { titres: [...x.jeux].sort((a, b) => b.note - a.note).slice(0, 40).map(t => [t.title, t.note, ...idDe_(t)]), total: x.jeux.length, envies: (x.envies || []).length, envieMoyenne: (x.envies || []).length ? x.envies.reduce((s, e) => s + e.note, 0) / x.envies.length : null, idees: idees.map(({ y, s }) => carteK(s.media, o.monde, y, s.D)) };
  }
  function test({ monde, de = 0, n = 12, ids = null }) { const j = pretJeux(monde); if (!j) return { pret: false }; const t = testEnvie(j, monde), l = (ids || t.restants).filter(id => j.B.parId.has(id) && j.mondeId(id) === monde); return { pret: true, ...t, restants: l.length, liste: l.slice(de, de + n).map(id => { const g = j.objet(id), c = carteJeu(j.enX(monde)(g), monde); return { ...c, note: null, sorte: null, raison: null, verdict: null, resume: g.r || g.resume || texte(g.appid), etiquettes: g.tags.slice(0, 12) }; }) }; }
  const testTirer = ({ monde, plus }) => { const j = pretJeux(monde); return j ? tirer(j, monde, plus) : []; };

  // ---------- un lien collé ----------
  const HOTES = [[/imdb\.com\/.*?(tt\d{6,})|^(tt\d{6,})$/i, "imdb"], [/myanimelist\.net\/manga\/(\d+)/i, "malm"], [/myanimelist\.net\/anime\/(\d+)/i, "mala"], [/mangabaka\.(?:org|dev)\/(\d+)/i, "mb"], [/store\.steampowered\.com\/app\/(\d+)/i, "steam"], [/vndb\.org\/(v\d+)/i, "vndb"], [/([\w-]+)\.itch\.io\/([\w-]+)/i, "itch"]];
  function lien(u, monde = "normal") {
    for (const [re, h] of HOTES) {
      const m = re.exec(String(u).trim()); if (!m) continue; const n = m[1] || m[2], dans = (media, md, id) => { const f = trouver(media, md, id); return f ? { media, monde: md, id } : null; }; let o = null;
      if (h === "imdb") for (const md of ["series", "films", "animes"]) o = o || (monde === "normal" && dans(md, "normal", n)); if (h === "malm") o = dans("mangas", monde, "m:" + n); if (h === "mb") o = dans("mangas", monde, "b:" + n); if (h === "steam") o = dans("jeux", monde, "s" + n);
      if (h === "mala" && monde === "normal") { const D = prete("animes", "normal"), x = D && D.xs.find(y => y.k && (y.k.se || []).some(e => e[0] === +n)); if (x) o = { media: "animes", monde, id: x.id }; }
      if ((h === "vndb" || h === "itch") && monde === "18" && recuDev()) { const d = dev18().d, x = h === "vndb" ? d.par.get("v:" + n) : d.xs.find(y => y.k.i === `${m[1]}/${m[2]}`.toLowerCase()); if (x) o = { media: "dev", monde, id: x.id }; }
      return { reconnu: h, trouve: o, carte: o && o.media !== "dev" ? (f => (o.media === "jeux" ? carteJeu(f.y, monde) : carteK(o.media, monde, f.x, f.D)))(trouver(o.media, monde, o.id)) : o ? dev18().d.carte(dev18().d.par.get(o.id)) : null };
    }
    return { reconnu: null, trouve: null, carte: null };
  }
  /** Films de la même saga, dans l'ordre : ceux d'avant, puis les suites (Wikidata, déjà triés par le robot) */
  function saga(id) {
    const D = prete("films", "normal"), x = D && D.par.get(id); if (!x || !x.k) return []; const suites = new Map(); for (const y of D.xs) if (y.k && y.k.su) suites.set(y.k.su, y);
    const vus = new Set([id]), avant = [], apres = []; for (let y = suites.get(id); y && !vus.has(y.id); y = suites.get(y.id)) { vus.add(y.id); avant.unshift(y); } for (let y = x.k.su && D.par.get(x.k.su); y && !vus.has(y.id); y = y.k && y.k.su && D.par.get(y.k.su)) { vus.add(y.id); apres.push(y); }
    return [...avant.map(y => ({ sens: "avant", carte: carteK("films", "normal", y, D) })), ...apres.map(y => ({ sens: "apres", carte: carteK("films", "normal", y, D) }))];
  }
  /** À côté du résumé, sur une grande fiche, avec ce que le compte contient déjà : la saga, les tomes, sinon les œuvres de la même personne. null = rien d'intéressant à montrer (les captures d'un jeu et les saisons viennent d'ailleurs) */
  function panneau(media, id, monde = "normal") {
    verifierMonde(media, monde); if (media === "jeux" || media === "series" || media === "animes") return null; const o = trouver(media, monde, id); if (!o || !o.x.k) return null; const { x, D } = o, k = x.k;
    if (media === "films") { const s = saga(id); if (s.length) { const n = s.filter(y => y.sens === "avant").length, l = s.map(y => y.carte); l.splice(n, 0, carteK(media, monde, x, D)); return { sorte: "saga", titre: "La saga", ici: n, cartes: l }; } }
    if (k.tm && k.tm.length > 1) { const lu = x.ch || 0, t = k.tm.map(t => ({ numero: t[0], titre: t[1] || null, date: t[2] || null, note: t[3] || null, lu: t[0] <= lu })); return { sorte: "tomes", titre: "Les tomes", ici: t.findIndex(y => !y.lu), tomes: t, venir: venir(k, C) }; }
    const par = new Set((k.th || []).filter(t => t[0] === "@")); if (!par.size) return null; const dans = y => y.id !== id && y.k && y.s !== "non" && (monde !== "18" || !mangaEvoqueMineurs(y)) && (y.k.th || []).some(t => par.has(t));
    const l = garder(monde, D.xs.filter(dans).sort((a, b) => pour(b) - pour(a)).slice(0, 8), mondeK(media)); if (!l.length) return null; const noms = [...par].filter(p => l.some(y => y.k.th.includes(p))).map(p => p.slice(1));
    return { sorte: "createur", titre: noms.length === 1 ? `Aussi de ${noms[0]}` : "Des mêmes auteurs", noms, cartes: l.map(y => carteK(media, monde, y, D)) };
  }
  /** Pastilles : nombre de suites à voir ou à lire, par média. Le 18+ se demande à part, explicitement */
  function compteurs(monde = "normal") {
    const aFaire = {}; for (const m of ["series", "films", "animes", "mangas", "livres", "bd"]) { if (monde === "18" && m !== "mangas") continue; const D = prete(m, monde); if (D) aFaire[m] = D.desc.aFaire(D, C); }
    return { aFaire, total: Object.values(aFaire).reduce((s, n) => s + n, 0) };
  }
  /** ses réglages de la v1 : période, langues et genres masqués, source… Valeurs de départ des filtres */
  const reglages = () => { const { test: _, enfantsMain: _e, mondes: _m, ...r } = contexte().reg; return r; };
  const etatDonnees = () => ({ jeux: !!pretJeux("normal"), ...Object.fromEntries(Object.entries(DOC).map(([m, d]) => [m, pretD(d)])), robots: Object.fromEntries(Object.entries(brut).map(([d, D]) => [d, (D.robot || {}).maj || null])), robotJeux: fichiers.robot_status || null, notesImportees: base.length, refuses: jeux ? jeux.refuses : null, plateformes: jeux ? jeux.plateformes : null, recents: jeux ? jeux.recents() : null });
  const tout = { liste, cartes, fiche, chercher, accueil, miens, vitrine, suivis, enDev, devListe, captures, goutsEcran, gout, test, testTirer, lien, saga, voisins, panneau, nombres, compteurs, reglages, etatDonnees };
  /** Contenu 18+ éteint sur cet appareil : toute question qui le concerne reçoit une réponse vide, quel que soit l'écran qui la pose */
  if (sans18) {
    const RIEN = { liste: { pret: false }, fiche: null, chercher: {}, miens: [], suivis: [], enDev: { pret: false }, devListe: [], captures: { pret: false }, goutsEcran: { pret: false }, gout: null, test: { pret: false }, testTirer: [], lien: { reconnu: null, trouve: null, carte: null }, voisins: [], panneau: null, compteurs: { aFaire: {}, total: 0 } }, d18 = q => !!q && (q.monde === "18" || q.media === "dev" || /18$/.test(q.profil || ""));
    const vise = { liste: d18, goutsEcran: d18, gout: d18, test: d18, testTirer: d18, fiche: (m, i, w) => w === "18" || m === "dev", voisins: (m, i, w) => w === "18" || m === "dev", panneau: (m, i, w) => w === "18" || m === "dev", chercher: (q, w) => w === "18", lien: (u, w) => w === "18", miens: w => w === "18", compteurs: w => w === "18", suivis: (m, w) => w === "18", enDev: () => true, devListe: () => true, captures: () => true };
    for (const [n, f] of Object.entries(vise)) { const vrai = tout[n]; tout[n] = (...a) => (f(...a) ? structuredClone(RIEN[n]) : vrai(...a)); } tout.nombres = l => l.map(q => (d18(q) ? null : nombres([q])[0]));
  }
  return { ...entrees, _geste, entrees, ...tout, etiquettes: (n, t) => { etiquettes[n] = t; }, FICHIERS, _pour: pour };
}
