/* Jeux, côtés normal et 18+ : port sans interface de app.js v1 (assemblage du catalogue, score, écrans).
   Les identifiants (« s<appid> », « t:<titre> »), `suivreAlias` et la fusion des éditions sont ceux de la v1 : ce sont les clés de ses notes. */
import { Scoring as Sc } from "../noyau/score.js";
import { JOUR, norm, jourLocal, partie, nonVides } from "../noyau/outils.js";
import { evoqueMineurs } from "../noyau/regles.js";
const CDN = "https://shared.akamai.steamstatic.com/store_item_assets/", idDe = (title, appid) => appid ? "s" + appid : "t:" + norm(title);
const sur = l => l && l.appid && (l.confidence === "sur" || l.confidence === "manuel"), NOTABLES = ["fini", "pause", "encours"], tete = g => g.tags.slice(0, 8);
export const FICHIERS = ["sheet_games", "sheet_steam", "steam_games", "robot_status", "taxo", "catalogue_games", "appid_overrides", "console_games", "adultes_games", "avenir_games"];   // descriptions : à part, à l'ouverture d'une fiche

/** f = les fichiers publics ; base = ses notes importées (privées) ; adulteMain = son classement à la main */
export function assembler(f, base, C) {
  const B = { jeux: [], parId: new Map(), finisBase: new Map(), alias: new Map(), avenir: new Map(), status: f.robot_status || null, taxo: f.taxo || { genres: {}, adulte: { tags: [], rang_max: 8 } }, horsAlphabet: 0 };
  const g_ = n => (f[n] || {}).games || [], sheet = g_("sheet_games"), links = structuredClone(f.sheet_steam || {}), consoles = f.console_games || {};
  for (const [t, o] of Object.entries(f.appid_overrides || {})) {
    if (t.startsWith("_")) continue; const m = o && typeof o === "object" ? o : { appid: o }, l = links[t];
    if (l && (l.confidence !== "manuel" || l.appid !== m.appid || l.nom !== m.nom)) links[t] = { ...m, confidence: "manuel" };
  }
  const ajouter = g => { if (!B.parId.has(g.id)) { B.parId.set(g.id, g); B.jeux.push(g); const n = norm(g.title); if (!parNom.has(n)) parNom.set(n, g); } }, parNom = new Map();
  for (const g0 of sheet) {
    const g = { ...g0, tags: Sc.normTags(g0.tags), repere: true }, l = links[g.title];
    if (sur(l)) { g.appid = l.appid; g.image = g.image || l.image; if (!g.metacritic && l.steamdb) { g.steamdb = l.steamdb; g.steamdbN = l.steamdbN; } }
    if (l && l.nom) g.title = l.nom;
    g.id = idDe(g.title, g.appid); ajouter(g);
  }
  const passage = ((B.status || {}).started || "9999").slice(0, 10);
  for (const s of g_("steam_games")) {
    if (!norm(s.title)) { if ((s.firstSeen || "") >= passage) B.horsAlphabet++; continue; }
    const g = { ...s, tags: Sc.normTags(s.tags), id: idDe(s.title, s.appid), recent: true }, deja = B.parId.get(g.id) || parNom.get(norm(g.title));
    if (deja) { deja.recent = true; deja.firstSeen = s.firstSeen; deja.image = deja.image || g.image; if (g.steamdb && deja.appid === g.appid) { deja.steamdb = g.steamdb; deja.steamdbN = g.steamdbN; } continue; }
    ajouter(g);
  }
  const duStore = (c, noms) => {
    const g = { ...c, platform: "PC", id: idDe(c.title, c.appid), tags: Sc.normTags(noms ? c.tags.map(t => noms[t]).filter(Boolean) : c.tags) };
    if (c.date) g.year = +c.date.slice(0, 4); if (c.img) g.image = CDN + c.img;
    if (!Sc.intrus(g.title, g.tags)) ajouter(g);
  };
  for (const c of g_("catalogue_games")) duStore(c, f.catalogue_games.tags);
  const recentMin = new Date(C.t - 60 * JOUR).toISOString().slice(0, 10);
  for (const c of g_("adultes_games")) { const deja = B.parId.get(idDe(c.title, c.appid)); if (deja) { deja.adulte = 1; deja.tagsAdultes = Sc.normTags(c.tags.map(t => f.adultes_games.tags[t]).filter(Boolean)); } else duStore({ ...c, recent: c.date >= recentMin }, f.adultes_games.tags); }
  // Consoles : ceux qui ne sont pas déjà là, et ceux de Steam qui existent aussi sur Switch
  const surSwitch = new Set(consoles.sur_switch), parTitre = new Map(B.jeux.map(g => [norm(g.title), g])), images = consoles.images || {};
  for (const g of B.jeux) { if (surSwitch.has(g.appid)) g.aussiSwitch = true; if (!g.image && images[g.title]) { g.image = images[g.title]; g.pochette = true; } }
  const surPC = new Set(B.jeux.filter(g => g.platform === "PC").map(g => norm(g.title)));
  for (const g of B.jeux) if (g.platform !== "PC" && surPC.has(norm(g.title))) g.ailleurs = 1;
  const connus = [...parTitre.keys(), ...base.map(p => norm(p.title))], titresConsole = new Set(g_("console_games").map(c => c.title));
  for (const c of g_("console_games")) {
    if (titresConsole.has(c.title.split(" – ")[0]) && c.title.includes(" – ")) continue;
    const n = norm(c.title), deja = parTitre.get(n);
    if (deja) { if (deja.platform === "PC") deja.aussiSwitch = true; else if (c.ailleurs) deja.ailleurs = 1; continue; }
    if (c.ailleurs && connus.some(t => t.startsWith(n))) continue;
    ajouter({ ...c, id: idDe(c.title), tags: Sc.normTags(c.tags), year: c.date ? +c.date.slice(0, 4) : null, pochette: true });
  }
  const fus = Sc.fusionnerEditions(B.jeux); B.jeux = fus.jeux; B.parId = new Map(B.jeux.map(g => [g.id, g])); B.alias = fus.alias;
  for (const g of sheet) if (sur(links[g.title])) { const id = "s" + links[g.title].appid; B.alias.set(idDe(g.title), fus.alias.get(id) || id); }
  const noms = new Map(); for (const g of B.jeux) { const n = norm(g.title); if (!noms.has(n)) noms.set(n, g.id); }
  for (const p of base) {
    const brut = p.appid ? "s" + p.appid : noms.get(norm(p.title)) || idDe(p.title), id = B.alias.get(brut) || brut;
    if (idDe(p.court) !== id) B.alias.set(idDe(p.court), id);
    B.finisBase.set(id, { id, title: p.title, court: p.court, note: p.note, tags: Sc.normTags(p.tags), appid: p.appid });
  }
  const av = f.avenir_games;
  for (const c of (av && av.games) || []) {
    const g = { ...c, id: idDe(c.title, c.appid), platform: "PC", tags: Sc.normTags(c.tags.map(t => av.tags[t]).filter(Boolean)), image: c.img && (c.appid ? CDN + c.img : c.img), pochette: !c.appid };
    if (!B.avenir.has(g.id)) B.avenir.set(g.id, g);
  }
  return B;
}

export function creerJeux(f, etat, base, C, textes = null) {
  const B = assembler(f, base, C), reg = C.reg, J = C.jourLocal, jeux = { ...(etat.jeux || {}) };
  for (const [vieux, id] of B.alias) { const e = jeux[vieux]; if (!e) continue; if (!jeux[id] || (e.maj || 0) > (jeux[id].maj || 0)) jeux[id] = e; delete jeux[vieux]; }   // suivreAlias
  for (const [id, e] of Object.entries(jeux)) { const g = e && e.statut === "attendu" && B.avenir.get(id); if (g && ((g.date || null) !== (e.d || null) || (g.p || null) !== (e.p || null))) jeux[id] = { ...e, d: g.date || null, p: g.p || null }; }
  const infoDe = id => { const e = jeux[id], b = B.finisBase.get(id); return e && e.supprime ? null : e || (b ? { t: b.title, statut: "fini", note: b.note } : null); };

  // ---------- les deux mondes ----------
  const adulteTags = new Set(B.taxo.adulte.tags), mondes = new Map();
  const mondeDe = g => { let m = mondes.get(g); if (!m) { const main = (reg.mondes || {})[g.id]; mondes.set(g, m = (C.sans18 && (g.adulte || tete(g).some(t => adulteTags.has(t))) ? true /* contenu 18+ éteint : un jeu 18+ rangé à la main côté normal ne se montre pas non plus */ : main ? main === "adultes" : !!g.adulte || tete(g).some(t => adulteTags.has(t))) ? "18" : "normal"); } return m; };
  const objet = id => B.parId.get(id) || B.avenir.get(id) || { id, title: (B.finisBase.get(id) || jeux[id] || {}).title || (jeux[id] || {}).t, tags: (B.finisBase.get(id) || {}).tags || Sc.normTags((jeux[id] || {}).tags) }, mondeId = id => mondeDe(objet(id));
  // Règle absolue 1 : un titre 18+ évoquant des personnages mineurs disparaît AVANT le score et les listes, les siennes comprises ; le ranger à la main côté normal n'y change rien
  const refus = new Set(), adulteDeNature = g => !!g.adulte || tete(g).some(t => adulteTags.has(t)), refuse = (g, texte = "") => (mondeDe(g) === "18" || adulteDeNature(g)) && evoqueMineurs([...(g.tags || []), ...(g.tagsAdultes || [])], [g.title, g.t, g.r, g.resume, texte].filter(Boolean).join(" "));
  const T = textes || new Map();
  for (const g of B.jeux) if (refuse(g, [T.get(g.appid), ...(g.editions || []).map(e => e.title)].filter(Boolean).join(" "))) refus.add(g.id);
  for (const g of B.avenir.values()) if (refuse(g, T.get(g.appid))) refus.add(g.id);
  for (const id of [...Object.keys(jeux), ...B.finisBase.keys()]) if (!refus.has(id) && refuse(objet(id), T.get(objet(id).appid || (id[0] === "s" ? +id.slice(1) : 0)))) refus.add(id);
  if (refus.size) { B.jeux = B.jeux.filter(g => !refus.has(g.id)); for (const id of refus) { B.parId.delete(id); B.avenir.delete(id); B.finisBase.delete(id); delete jeux[id]; } }

  const titreDe = id => { const g = B.parId.get(id) || B.avenir.get(id), i = infoDe(id), b = B.finisBase.get(id); return (g && g.title) || (b && b.title) || (i && i.t) || id; };
  const vus = etat.vus ? new Set(etat.vus) : null, nouveaux = new Set(vus ? B.jeux.filter(g => g.recent && [g, ...(g.editions || [])].some(x => !vus.has(x.id))).map(g => g.id) : []);
  const genreDe = x => { for (const t of x.g.tags) if (B.taxo.genres[t]) return B.taxo.genres[t]; return null; }, exclus = Sc.normTags(reg.exclus || ""), estExclu = g => exclus.length > 0 && tete(g).some(t => exclus.includes(t));
  const duree = g => g.hltb || g.dureeMed || null, estCoop = g => g.coop || g.tags.some(t => /co-op|coop/.test(t)), date = g => g.releaseDate || g.date || (g.year ? String(g.year) : "");

  // ---------- score : un classement par monde, aucun lien entre les deux ----------
  function notesActuelles() {
    const out = [];
    for (const id of new Set([...B.finisBase.keys(), ...Object.keys(jeux)])) {
      const i = infoDe(id); if (!i || !(NOTABLES.includes(i.statut) || i.rejouer) || typeof i.note !== "number") continue;
      const g = B.parId.get(id), b = B.finisBase.get(id);
      out.push({ id, title: (b && b.title) || (g && g.title) || i.t, note: i.note, statut: i.statut, rejouer: !!i.rejouer, tags: (b && b.tags.length ? b.tags : null) || (g && g.tags) || Sc.normTags(i.tags) });
    }
    return out;
  }
  const notes = notesActuelles(), avecQualite = p => { const { steamdb, steamdbN, metacritic, adulte } = B.parId.get(p.id) || {}; return { ...p, steamdb, steamdbN, metacritic, adulte }; };
  const finis = new Set(notes.filter(n => n.statut === "fini" || n.rejouer).map(n => Sc.sansEdition(n.title)));
  const pool = B.jeux.filter(g => { const i = infoDe(g.id); return i ? i.statut !== "fini" || i.rejouer : !finis.has(Sc.sansEdition(g.title)); });
  for (const n of notes) if (n.rejouer && !B.parId.has(n.id)) pool.push({ id: n.id, title: n.title, tags: n.tags, platform: /^s\d/.test(n.id) ? "PC" : "Hors Steam", appid: /^s\d/.test(n.id) ? +n.id.slice(1) : undefined });
  const envies = Object.entries((reg.test || {}).n || {}).filter(([id, n]) => n > 0 && B.parId.has(id)).map(([id, note]) => { const g = B.parId.get(id); return { id, note, tags: g.tags, origine: g.repere ? "sheet" : g.recent ? "recent" : "ancien" }; });
  const R = {}; 
  for (const m of ["normal", "18"]) {
    const n = notes.filter(x => mondeId(x.id) === m).map(avecQualite), c = Sc.classer(pool.filter(g => mondeDe(g) === m), n, envies.filter(e => mondeId(e.id) === m).map(avecQualite), m === "18" ? { ecart: Sc.ECART_ADULTE } : undefined);
    R[m] = { res: c, par: new Map(c.map(x => [x.g.id, x])), estimer: c.estimer, communs: c.communs, notes: n.length };
  }
  const prevuDe = (id, m) => { const x = R[m].par.get(id); if (x && x.score != null) return x; const e = x && R[m].estimer(x.g); return e ? { ...e, g: x.g, partiel: true } : null; };

  // ---------- à venir ----------
  const estSorti = g => !!g.date && g.date <= J || !B.avenir.has(g.id) && !!(B.parId.get(g.id) || {}).recent;
  const f_avenir = !!f.avenir_games;   // tant que le fichier des jeux à venir n'est pas là, un titre inconnu n'a pas de côté sûr : il attend
  const infosAttendu = id => { const e = jeux[id] || {}; return B.avenir.get(id) || { id, title: titreDe(id), date: e.d, p: e.p, image: e.img, tags: objet(id).tags || [], ...((o => o ? { adulte: o.adulte, appid: o.appid } : {})(B.parId.get(id))) }; };
  const cleDate = g => g.date ? g.date + ({ j: 0, m: 1, t: 2, a: 3 }[g.p] || 0) : "9999";
  const attendus = m => Object.keys(jeux).filter(id => (jeux[id] || {}).statut === "attendu" && (f_avenir || B.parId.has(id)) && mondeId(id) === m).map(id => ({ ...infosAttendu(id), id })).sort((x, y) => cleDate(x).localeCompare(cleDate(y)));
  const bientot = g => !(!g.date || g.p === "a" || g.p === "t") && (g.p === "m" ? g.date.slice(0, 8) + "01" : g.date) <= jourLocal(C.t, 31);
  const mois = g => { if (estSorti(g)) return "Déjà sortis"; if (!g.date) return "Sans date"; const d = new Date(g.date + "T12:00"), an = d.getFullYear(), maj = s => s.replace(/^./, c => c.toUpperCase()); return g.p === "a" ? `Courant ${an}` : g.p === "t" ? `${["1er", "2e", "3e", "4e"][Math.floor(d.getMonth() / 3)]} trimestre ${an}` : maj(d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" })); };

  // ---------- filtres ----------
  function filtrer(m, f, tout) {   // tout = false : seulement ce qui vaut pour « Sorties »
    const q = (f.q || "").trim().toLowerCase(), nq = norm(q), so = f.source || reg.source || "nouveaux", pl = f.plateforme || "Tous";
    return x => {
      const g = x.g, i = infoDe(g.id);
      if (!f.ecartes && ((i && i.statut === "non") || estExclu(g))) return false;
      if (mondeDe(g) !== m) return false; if (!tout) return true;
      if (!q && !(i && i.rejouer) && so !== "tout" && (so === "sheet") !== !!g.repere) return false;
      if (pl !== "Tous" && !(pl === "Switch" ? /^Switch/.test(g.platform) && !g.ailleurs : g.platform === pl)) return false;
      if (q && !norm(g.title).includes(nq) && !g.tags.some(t => t.includes(q))) return false;
      if (f.taille && Sc.notoriete(g) !== f.taille) return false;
      const h = duree(g); if (f.duree && (!h || (f.duree === "court" && h > 10) || (f.duree === "moyen" && (h <= 10 || h > 30)) || (f.duree === "long" && h <= 30))) return false;
      if (f.genres && f.genres.length && !f.genres.includes(genreDe(x))) return false;
      return !f.coop || !!estCoop(g);
    };
  }
  const passage = ((B.status || {}).started || "9999").slice(0, 10), trouve = x => (x.g.firstSeen || "") >= passage, sc = x => x.score ?? -1;
  const vues = {
    // « Explorer » de la v1 : 20 jeux variés, puis tous les autres par note prévue ; trois autres tris
    meilleurs(m, f, tri) {
      const ok = filtrer(m, f, true), avec = R[m].res.filter(x => x.score != null && ok(x)), noteDe = g => g.steamdb || (g.metacritic || {}).critic || 0;
      if (tri === "note") return [partie("tout", "", avec.sort((x, y) => noteDe(y.g) - noteDe(x.g)))];
      if (tri === "date") return [partie("tout", "", avec.sort((x, y) => date(y.g).localeCompare(date(x.g))))];
      if (tri === "inconnu") return [partie("tout", "", Sc.ordonner(avec.filter(x => x.inconnu).map(x => ({ x, score: x.qualite })), y => genreDe(y.x)).map(y => y.x))];
      const v = Sc.ordonner(avec, genreDe), deux = v.variee >= 20 && v.length > 20, sans = R[m].res.filter(x => x.score == null && ok(x));
      return deux ? [partie("variee", "Sélection variée", v.slice(0, 20)), partie("autres", "Tous les autres", [...v.slice(20), ...sans])] : [partie("tout", "", [...avec.sort((x, y) => y.score - x.score), ...sans])];
    },
    // « Aujourd'hui » de la v1 : trouvailles du dernier passage, puis un titre par jour
    sorties(m, f) {
      const dedans = R[m].res.filter(x => x.g.recent && filtrer(m, f, false)(x)), l = dedans.filter(x => !trouve(x)).sort((x, y) => date(y.g).localeCompare(date(x.g)) || sc(y) - sc(x)), jours = new Map();
      for (const x of l) { const d = date(x.g); jours.has(d) ? jours.get(d).push(x) : jours.set(d, [x]); }
      return [partie("trouves", "Trouvés au dernier passage du robot", dedans.filter(trouve).sort((x, y) => sc(y) - sc(x))), ...[...jours].map(([d, l]) => partie("jour:" + d, d, l, { jour: d.length === 10 ? d : null }))];
    },
    // Nouveau en v2 (inventaire 286) : les sorties les plus commentées
    populaires(m, f) {
      const ok = filtrer(m, { ...f, source: "tout" }, true), min = jourLocal(C.t, -(f.periode || 60));
      return [partie("tout", "", R[m].res.filter(x => x.g.recent && date(x.g).length === 10 && date(x.g) >= min && ok(x)).sort((x, y) => (y.g.steamdbN || 0) - (x.g.steamdbN || 0) || sc(y) - sc(x)))];
    },
    avenir(m, f, choix = "attendus") {
      const suivis = attendus(m), ids = new Set(suivis.map(g => g.id)), q = norm(f.q || ""), ok = g => (!f.plateforme || (g.plat || []).includes(f.plateforme)) && (!q || norm(g.title).includes(q));
      let l = choix === "moi" ? suivis.filter(ok) : [...B.avenir.values()].filter(g => mondeDe(g) === m && !(g.date && g.date < J)).filter(ok);
      if (choix === "attendus") return [partie("tout", "", l.sort((x, y) => x.rang - y.rang))];
      if (choix === "calendrier" && !f.tout && !q) l = l.filter(g => g.rang <= (m === "18" ? 5150 : 300) || ids.has(g.id));
      const gr = new Map(); for (const g of l.sort((x, y) => cleDate(x).localeCompare(cleDate(y)) || (x.rang || 0) - (y.rang || 0))) { const t = mois(g); gr.has(t) ? gr.get(t).push(g) : gr.set(t, [g]); }
      return [...gr].map(([t, l]) => partie(t, t, l));
    },
  };
  const enX = m => g => g.g ? g : R[m].par.get(g.id) || { g };
  function suivi(m) {
    const l = attendus(m), cours = R[m].res.filter(x => { const i = infoDe(x.g.id); return i && (i.statut === "encours" || (i.statut === "pause" && i.reprendre)); }), P = pile(m);
    return { reprendre: cours, sortis: l.filter(estSorti), bientot: l.filter(g => !estSorti(g) && bientot(g)), cours: P.cours };
  }
  function pile(m) {
    const ids = Object.keys(jeux).filter(id => mondeId(id) === m), de = (...st) => ids.filter(id => st.includes((infoDe(id) || {}).statut)), score = new Map(ids.map(id => [id, (prevuDe(id, m) || {}).score ?? -1])), tri = l => l.sort((x, y) => (score.get(y) ?? -1) - (score.get(x) ?? -1));
    const rejouer = ids.filter(id => { const i = infoDe(id); return i && i.rejouer && (i.statut === "fini" || i.statut === "envie"); });
    return { jouer: tri([...new Set([...de("envie"), ...rejouer, ...attendus(m).filter(estSorti).map(g => g.id)])]), cours: [...de("encours"), ...de("pause")], ecartes: tri(de("non")), finis: notes.filter(p => (p.statut === "fini" || p.rejouer && p.statut === "envie") && mondeId(p.id) === m) };
  }
  function mes(m, f = {}, tri = "note") {
    const P = pile(m), q = norm(f.q || ""), ok = t => !q || norm(t).includes(q), par = l => l.filter(id => ok(titreDe(id))).map(id => ({ g: objet(id) })), re = id => !!(infoDe(id) || {}).rejouer;
    const tous = P.finis.map(p => ({ ...p, est: R[m].estimer({ ...(B.parId.get(p.id) || {}), id: p.id, tags: p.tags }) })), rn = Sc.centiles(tous.map(p => p.note)), rE = Sc.centiles(tous.map(p => p.est.score));
    for (const p of tous) p.ecart = rn(p.note) - rE(p.est.score);
    const finis = tous.filter(p => ok(p.title)).sort(tri === "estime" ? (x, y) => y.est.score - x.est.score : tri === "ecart" ? (x, y) => Math.abs(y.ecart) - Math.abs(x.ecart) : (x, y) => y.note - x.note);
    return { avoir: par(P.jouer.filter(id => !f.sorte || re(id) === (f.sorte === "rejouer"))), cours: par(P.cours), ecartes: par(P.ecartes), finis: finis.map(p => ({ g: objet(p.id), fini: p })) };
  }
  const accueil = () => R.normal.res.filter(x => x.g.recent && x.score != null && (infoDe(x.g.id) || {}).statut !== "non" && !estExclu(x.g)).sort((x, y) => nouveaux.has(y.g.id) - nouveaux.has(x.g.id) || y.score - x.score).slice(0, 12);
  function chercher(m, texte) {
    const q = texte.trim().toLowerCase(), nq = norm(q); if (!q) return { miens: [], autres: [] };
    const mien = id => { const i = infoDe(id); return i && i.statut && i.statut !== "non"; }, l = vues.meilleurs(m, { q }).flatMap(p => p.l), ids = new Set([...Object.keys(jeux), ...B.finisBase.keys()]);
    const miens = [...ids].filter(id => mien(id) && nq && norm(titreDe(id)).includes(nq) && mondeId(id) === m).map(id => ({ g: objet(id) })), pris = new Set(miens.map(x => x.g.id));
    const avenir = nq.length < 3 ? [] : [...B.avenir.values()].filter(g => mondeDe(g) === m && !B.parId.has(g.id) && !pris.has(g.id) && norm(g.title).includes(nq)).sort((x, y) => x.rang - y.rang).slice(0, 12).map(g => ({ g }));
    return { miens, autres: [...l.filter(x => !pris.has(x.g.id)), ...avenir] };
  }
  return { B, R, vues, suivi, mes, pile, accueil, chercher, enX, prevuDe, infoDe, mondeDe, mondeId, objet, titreDe, estSorti, infosAttendu, nouveaux, duree, estCoop, genreDe, estExclu, refuses: refus.size, notes, envies: envies.map(e => ({ ...e })), test: reg.test || null, siens: Object.keys(jeux), brutDe: id => jeux[id] || null,
    recents: () => B.jeux.filter(g => g.recent).flatMap(g => [g, ...(g.editions || [])].map(x => x.id)), plateformes: ["Tous", ...new Set(B.jeux.map(g => (g.platform || "PC").replace("Switch 2", "Switch")))] };
}
