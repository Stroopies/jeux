// Pioche — logique de la page (lot 0 : score v2, statuts, notation en un geste, filtres)
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const LS = "pioche.v1", LS_ANCIEN = "jeux.played.v1";
const PAS = 60;
const STATUTS = { attendu: "J'attends", envie: "Envie", encours: "En cours", pause: "En pause", fini: "Fini", non: "Pas pour moi" };

const normes = new Map();   // des centaines de milliers d'appels au démarrage, toujours sur les mêmes titres
const norm = t => {
  let n = normes.get(t);
  if (n === undefined) normes.set(t, n = (t || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\(steam\)|™|®|©/g, "").replace(/[^a-z0-9]+/g, ""));
  return n;
};
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n, d = 0) => (n == null || isNaN(n)) ? "–" : Number(n).toFixed(d).replace(".", ",");
const fmtInt = n => n == null ? "–" : Number(n).toLocaleString("fr-FR");
const idDe = (title, appid) => appid ? "s" + appid : "t:" + norm(title);

const S = {
  jeux: [], parId: new Map(), finisBase: new Map(), alias: new Map(), avenir: new Map(), av: { vue: "attendus", plat: "", tout: false, limite: 48, q: "" }, status: null, lies: new Map(), taxo: { genres: {}, adulte: { tags: [], rang_max: 8 } },
  plat: "Tous", limite: PAS, nouveauxIds: new Set(), monde: "jeux", pile: { vue: "jouer", filtre: "", limite: 48 }, limiteTags: 30, familles: new Map(), tagOuvert: "", famOuverte: "", limiteRecents: 40, estimer: {}, communs: {}, nbNotes: {}, desc: new Map(), res: [], etat: null,
};

// ---------- état local (statuts, notes, réglages) ----------
function chargerEtat() {
  let e = null;
  try { e = JSON.parse(localStorage.getItem(LS)); } catch {}
  return e || { jeux: {}, reglages: { exclus: "", adultes: "tous" }, vus: null };
}
function sauverLocal() { try { localStorage.setItem(LS, JSON.stringify(S.etat)); } catch {} }
function sauver() { sauverLocal(); S.nuage?.changement(); }

// ---------- synchronisation (Firebase, chargée à la demande) ----------
function majNuage(nu) {
  const b = $("#cloudBtn");
  const txt = { hors: "Se connecter", connexion: "Connexion…", synchro: "Synchro…", ok: "☁ Synchronisé", erreur: "☁ Erreur" }[nu.etat] || "Se connecter";
  b.textContent = txt;
  b.title = nu.user ? `Connecté : ${nu.user.nom}${nu.err ? " · " + nu.err : ""} (cliquer pour se déconnecter)` : "Retrouver tes statuts et tes notes sur tous tes appareils (ton compte Google)";
  b.classList.toggle("on", nu.etat === "ok");
  b.classList.toggle("bad", nu.etat === "erreur");
  if (nu.err && nu.etat !== "ok") toast("Synchro : " + nu.err);
  if (nu.user) import("./nuage.js?v=05d0ef4d").then(m => m.NU.user && (Series.ouvrir(m), Animes.ouvrir(m), Films.ouvrir(m), Mangas.ouvrir(m), Livres.ouvrir(m), Dev.ouvrir(m), Captures.ouvrir(m))); else if (nu.etat === "hors" && !nu.err) { Series.fermer(); Animes.fermer(); Films.fermer(); Mangas.fermer(); Livres.fermer(); Dev.fermer(); Captures.fermer(); Recherches.effacer(); }
}
const dejaConnecte = () => { try { return !!localStorage.getItem("pioche.nuage"); } catch { return false; } };
async function chargerNuage() {
  if (S.nuage) return S.nuage;
  const m = await import("./nuage.js?v=05d0ef4d");
  await m.init({
    lire: () => S.etat,
    ecrire: e => { S.etat.jeux = e.jeux; suivreAlias(); S.etat.reglages = { ...S.etat.reglages, ...e.reglages }; sauverLocal(); appliquerReglages(); rendre(); },
    etat: majNuage,
    lireBase,
    baseRecue: b => { if (ecrireBase(b)) location.reload(); },
    baseEnLigne: () => { S.baseEnLigne = true; majEtatNotes(); },
  });
  S.nuage = m;
  return m;
}
function appliquerReglages() {
  $("#exclus").value = S.etat.reglages.exclus || "";
}
function migrerAncien() {
  let ancien = null;
  try { ancien = JSON.parse(localStorage.getItem(LS_ANCIEN)); } catch {}
  if (!ancien || S.etat.migre) return;
  for (const e of Object.values(ancien)) {
    const g = trouver(e.title), id = g ? g.id : idDe(e.title);
    S.etat.jeux[id] = e.deleted ? { t: e.title, supprime: true } : { t: e.title, statut: "fini", note: e.note, tags: e.tags, maj: Date.now() };
  }
  S.etat.migre = true; sauver();
}

// Un titre corrigé change l'identifiant du jeu : les modifications enregistrées sous l'ancien suivent (la plus récente gagne)
function suivreAlias() {
  for (const [vieux, id] of S.alias) {
    const e = S.etat.jeux[vieux]; if (!e) continue;
    if (!S.etat.jeux[id] || (e.maj || 0) > (S.etat.jeux[id].maj || 0)) S.etat.jeux[id] = e;
    delete S.etat.jeux[vieux];
  }
}

// Gros fichier : lu une seule fois, et seulement quand il ouvre les jeux
function chargerDescriptions() {
  if (S.descLues || !S.pret || document.body.dataset.media !== "jeux") return;
  S.descLues = true;
  for (const f of ["descriptions", "adultes_descriptions"]) charger(`data/${f}.json`, null).then(d => { if (d) { for (const [i, t] of d.textes) S.desc.set(i, t); rendre(); } });
}
async function charger(path, defaut) {
  try { const r = await fetch(path + "?v=" + Date.now()); return r.ok ? await r.json() : defaut; } catch { return defaut; }
}

// ---------- notes importées du sheet : privées ----------
// Elles vivent dans ce navigateur (pioche.base) et dans le compte Firebase (doc pioche/base), jamais dans le dépôt public.
const LS_BASE = "pioche.base";
function lireBase() { try { const b = JSON.parse(localStorage.getItem(LS_BASE)); return Array.isArray(b) && b.length ? b : null; } catch { return null; } }
function ecrireBase(b) { try { localStorage.setItem(LS_BASE, JSON.stringify(b)); return true; } catch { return false; } }
function majEtatNotes() {
  const b = lireBase(), n = b ? b.length : 0, el = $("#etatNotes");
  el.textContent = !n ? "Tes notes importées ne sont pas sur cet appareil : connecte-toi (bouton en haut) ou restaure une sauvegarde."
    : S.baseEnLigne ? `✓ Tes ${n} notes importées sont enregistrées dans ton compte et sur cet appareil.`
    : `Tes ${n} notes importées ne sont que sur cet appareil : connecte-toi (bouton en haut) pour les enregistrer dans ton compte.`;
  el.classList.toggle("ok", !!(n && S.baseEnLigne));
}

// ---------- données ----------
async function init() {
  S.etat = chargerEtat();
  const [sheet, links, steam, status, taxo, cat, manuels, consoles, adultes] = await Promise.all([
    charger("data/sheet_games.json", { games: [] }), charger("data/sheet_steam.json", {}),
    charger("data/steam_games.json", { games: [] }),
    charger("data/robot_status.json", null), charger("data/taxo.json", null),
    charger("data/catalogue_games.json", { games: [] }), charger("data/appid_overrides.json", {}), charger("data/console_games.json", { games: [] }),
    charger("data/adultes_games.json", { games: [] }),
  ]);
  if (taxo) S.taxo = taxo;
  for (const f of S.taxo.familles || []) for (const t of f.tags) S.familles.set(t, f.cle);
  S.status = status;
  const sur = l => l && l.appid && (l.confidence === "sur" || l.confidence === "manuel");

  // Corrections manuelles : valables tout de suite, sans attendre le prochain passage du robot
  for (const [t, o] of Object.entries(manuels)) {
    if (t.startsWith("_")) continue;
    const m = o && typeof o === "object" ? o : { appid: o };
    const l = links[t];
    if (l && (l.confidence !== "manuel" || l.appid !== m.appid || l.nom !== m.nom)) links[t] = { ...m, confidence: "manuel" };
  }

  const ajouter = g => { if (!S.parId.has(g.id)) { S.parId.set(g.id, g); S.jeux.push(g); } };
  for (const g0 of sheet.games) {
    const g = { ...g0, tags: Scoring.normTags(g0.tags), repere: true }, l = links[g.title];
    if (sur(l)) {
      g.appid = l.appid; g.image = g.image || l.image;
      if (!g.metacritic && l.steamdb) { g.steamdb = l.steamdb; g.steamdbN = l.steamdbN; }
    }
    if (l && l.nom) g.title = l.nom;
    g.id = idDe(g.title, g.appid);
    ajouter(g);
  }
  const passage = ((S.status || {}).started || "9999").slice(0, 10); S.horsAlphabet = 0;
  for (const s of steam.games) {
    if (!norm(s.title)) { if ((s.firstSeen || "") >= passage) S.horsAlphabet++; continue; }   // titre sans lettre latine : presque toujours non traduit, et tous se confondraient
    const g = { ...s, tags: Scoring.normTags(s.tags), id: idDe(s.title, s.appid), recent: true };
    const deja = S.parId.get(g.id) || S.jeux.find(x => norm(x.title) === norm(g.title));
    if (deja) {
      deja.recent = true; deja.firstSeen = s.firstSeen; deja.image = deja.image || g.image;
      if (g.steamdb && deja.appid === g.appid) { deja.steamdb = g.steamdb; deja.steamdbN = g.steamdbN; }
      continue;
    }
    ajouter(g);
  }
  // Catalogue complet : bons jeux plus anciens trouvés par le robot
  const duStore = (c, noms) => {
    const g = { ...c, platform: "PC", id: idDe(c.title, c.appid), tags: Scoring.normTags(noms ? c.tags.map(t => noms[t]).filter(Boolean) : c.tags) };
    if (c.date) g.year = +c.date.slice(0, 4);
    if (c.img) g.image = "https://shared.akamai.steamstatic.com/store_item_assets/" + c.img;
    if (!Scoring.intrus(g.title, g.tags)) ajouter(g);   // l'identifiant contient l'appid : un jeu déjà connu n'est pas ajouté deux fois
  };
  for (const c of cat.games) duStore(c, cat.tags);
  // Jeux adultes, que la recherche publique de Steam cache en partie : seuils plus bas, dans leur propre fichier
  const recentMin = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  for (const c of adultes.games) {
    const deja = S.parId.get(idDe(c.title, c.appid));
    if (deja) deja.adulte = 1; else duStore({ ...c, recent: c.date >= recentMin }, adultes.tags);
  }
  // Jeux Switch (Wikidata + Wikipédia) : ceux qui ne sont pas déjà là, et ceux de Steam qui existent aussi sur Switch
  const surSwitch = new Set(consoles.sur_switch), parTitre = new Map(S.jeux.map(g => [norm(g.title), g]));
  for (const g of S.jeux) { if (surSwitch.has(g.appid)) g.aussiSwitch = true; if (!g.image && (consoles.images || {})[g.title]) { g.image = consoles.images[g.title]; g.pochette = true; } }
  const surPC = new Set(S.jeux.filter(g => g.platform === "PC").map(g => norm(g.title)));
  for (const g of S.jeux) if (g.platform !== "PC" && surPC.has(norm(g.title))) g.ailleurs = 1;   // noté « Switch » dans le sheet, mais aussi sur PC
  const connus = [...parTitre.keys(), ...(lireBase() || []).map(p => norm(p.title))];
  const titresConsole = new Set(consoles.games.map(c => c.title));
  for (const c of consoles.games) {
    if (titresConsole.has(c.title.split(" – ")[0]) && c.title.includes(" – ")) continue;   // extension ou réédition d'un jeu déjà listé
    const n = norm(c.title), deja = parTitre.get(n);
    if (deja) { if (deja.platform === "PC") deja.aussiSwitch = true; else if (c.ailleurs) deja.ailleurs = 1; continue; }
    if (c.ailleurs && connus.some(t => t.startsWith(n))) continue;   // sorti aussi sur PC sous un titre plus long (« … Definitive Edition »)
    ajouter({ ...c, id: idDe(c.title), tags: Scoring.normTags(c.tags), year: c.date ? +c.date.slice(0, 4) : null, pochette: true });
  }
  // Un remaster et l'original = un seul jeu, avec la meilleure des deux notes
  const fus = Scoring.fusionnerEditions(S.jeux);
  S.jeux = fus.jeux; S.parId = new Map(S.jeux.map(g => [g.id, g])); S.alias = fus.alias;
  for (const g of sheet.games) if (sur(links[g.title])) { const id = "s" + links[g.title].appid; S.alias.set(idDe(g.title), fus.alias.get(id) || id); }
  // Jeux notés (base du sheet) : identifiés par leur appid quand le robot l'a trouvé
  for (const p of lireBase() || []) {
    const appid = p.appid, titre = p.title;
    const brut = appid ? "s" + appid : (S.jeux.find(x => norm(x.title) === norm(titre)) || {}).id || idDe(titre), id = S.alias.get(brut) || brut;
    if (idDe(p.court) !== id) S.alias.set(idDe(p.court), id);   // ancien identifiant, d'avant la correction du nom
    S.finisBase.set(id, { id, title: titre, court: p.court, note: p.note, tags: Scoring.normTags(p.tags), appid });
  }
  migrerAncien();
  suivreAlias();

  // « Nouveau depuis ta dernière visite »
  const vus = S.etat.vus ? new Set(S.etat.vus) : null;
  if (vus) for (const g of S.jeux) if (g.recent && [g, ...(g.editions || [])].some(x => !vus.has(x.id))) S.nouveauxIds.add(g.id);
  S.etat.vus = S.jeux.filter(g => g.recent).flatMap(g => [g, ...(g.editions || [])].map(x => x.id)); sauver();

  const plats = ["Tous", ...new Set(S.jeux.map(g => (g.platform || "PC").replace("Switch 2", "Switch")))];
  $("#platforms").innerHTML = plats.map(p => `<button class="chip${p === "Tous" ? " on" : ""}" data-p="${esc(p)}">${esc(p)}</button>`).join("");
  appliquerReglages();
  $("#allTitles").innerHTML = [...new Set([...S.jeux.map(g => g.title), ...[...S.finisBase.values()].map(p => p.title)])]
    .sort().map(t => `<option value="${esc(t)}">`).join("");
  rendre(); majEtatNotes();
  S.pret = true; chargerDescriptions(); chargerAvenir();
  if (dejaConnecte()) chargerNuage().catch(e => { console.warn("Synchro indisponible", e); majNuage({ etat: "hors", err: "pas de réseau" }); });
}

function trouver(title) {
  const n = norm(title);
  return S.jeux.find(g => norm(g.title) === n || (g.editions || []).some(e => norm(e.title) === n)) || null;
}
// Jeux connus dont le nom complet contient les mots tapés (nom raccourci), les plus connus d'abord
function proches(nom) {
  const mots = String(nom).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (mots.join("").length < 3) return [];
  const tous = new Map([...S.jeux.map(g => [g.id, g]), ...S.finisBase]);
  return [...tous.values()].filter(g => { const t = " " + g.title.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " "); return mots.every(m => t.includes(" " + m)); })
    .sort((a, b) => (b.steamdbN || 0) - (a.steamdbN || 0)).slice(0, 5);
}

// Statut effectif d'un jeu : base du sheet (fini + note) puis modifications locales
function infoDe(id) {
  const e = S.etat.jeux[id], b = S.finisBase.get(id);
  if (e && e.supprime) return null;
  if (e) return e;
  if (b) return { t: b.title, statut: "fini", note: b.note };
  return null;
}
const NOTABLES = ["fini", "pause", "encours"];   // un jeu en pause peut être noté ; repris, il garde sa note
function notesActuelles() {
  const out = [], ids = new Set([...S.finisBase.keys(), ...Object.keys(S.etat.jeux)]);
  for (const id of ids) {
    const i = infoDe(id);
    if (!i || !(NOTABLES.includes(i.statut) || i.rejouer) || typeof i.note !== "number") continue;
    const g = S.parId.get(id), b = S.finisBase.get(id);
    const tags = (b && b.tags.length ? b.tags : null) || (g && g.tags) || Scoring.normTags(i.tags);
    out.push({ id, title: (b && b.title) || (g && g.title) || i.t, note: i.note, statut: i.statut, rejouer: !!i.rejouer, tags });
  }
  return out;
}

// ---------- filtres ----------
const tete = g => g.tags.slice(0, 8);
// Deux mondes séparés : « jeux » et « adultes ». Un classement à la main (bouton dans Détail) l'emporte.
const estAdulte = g => { const m = (S.etat.reglages.mondes || {})[g.id]; return m ? m === "adultes" : !!g.adulte || tete(g).some(t => S.taxo.adulte.tags.includes(t)); };
const mondeDe = g => (estAdulte(g) ? "adultes" : "jeux");
const mondeId = id => mondeDe(S.parId.get(id) || S.avenir.get(id) || { id, tags: (S.finisBase.get(id) || {}).tags || Scoring.normTags((S.etat.jeux[id] || {}).tags) });
const estCoop = g => g.coop || g.tags.some(t => /co-op|coop/.test(t));
const genreDe = x => { for (const t of x.g.tags) if (S.taxo.genres[t]) return S.taxo.genres[t]; return null; };
const exclus = () => Scoring.normTags(S.etat.reglages.exclus || "");
const estExclu = g => { const ex = exclus(); return ex.length && tete(g).some(t => ex.includes(t)); };
const duree = g => g.hltb || g.dureeMed || null;
const dureeTxt = g => g.hltb ? fmt(g.hltb) + " h" : g.dureeMed ? "~" + fmt(g.dureeMed) + " h joué" : "";

// Réponses au test d'envie, avec leurs étiquettes et leur origine
function enviesActuelles() {
  return Object.entries((S.etat.reglages.test || {}).n || {}).filter(([id, n]) => n > 0 && S.parId.has(id))
    .map(([id, note]) => { const g = S.parId.get(id); return { id, note, tags: g.tags, origine: g.repere ? "sheet" : g.recent ? "recent" : "ancien" }; });
}

// Un jeu noté, avec sa note publique si le catalogue la connaît
const avecQualite = p => { const { steamdb, steamdbN, metacritic, adulte } = S.parId.get(p.id) || {}; return { ...p, steamdb, steamdbN, metacritic, adulte }; };

function calculer() {
  const notes = notesActuelles();
  const finis = new Set(notes.filter(n => n.statut === "fini" || n.rejouer).map(n => Scoring.sansEdition(n.title)));
  const pool = S.jeux.filter(g => { const i = infoDe(g.id); return i ? i.statut !== "fini" || i.rejouer : !finis.has(Scoring.sansEdition(g.title)); });
  // « À rejouer » mais absent du catalogue (hors Steam, retiré…) : fiche minimale
  for (const n of notes) if (n.rejouer && !S.parId.has(n.id)) pool.push({ id: n.id, title: n.title, tags: n.tags, platform: /^s\d/.test(n.id) ? "PC" : "Hors Steam", appid: /^s\d/.test(n.id) ? +n.id.slice(1) : undefined });
  const envies = enviesActuelles();
  // Rien n'a changé dans ses notes (simple filtre, recherche…) : on garde le classement déjà calculé
  const cle = JSON.stringify([pool.length, notes.map(n => [n.id, n.note, n.rejouer]), envies.map(e => [e.id, e.note]), S.etat.reglages.mondes || {}]);
  if (cle === S.cleCalcul) return;
  S.cleCalcul = cle;
  // Chaque monde a ses notes, ses réponses au test et ses rangs : l'un n'influence jamais l'autre
  S.res = ["jeux", "adultes"].flatMap(m => {
    const n = notes.filter(x => mondeId(x.id) === m).map(avecQualite);
    S.nbNotes[m] = n.length;
    const c = Scoring.classer(pool.filter(g => mondeDe(g) === m), n, envies.filter(e => mondeId(e.id) === m).map(avecQualite), m === "adultes" ? { ecart: Scoring.ECART_ADULTE } : undefined);
    S.estimer[m] = c.estimer; S.communs[m] = c.communs;
    return c;
  });
  S.parRes = new Map(S.res.map(x => [x.g.id, x]));
}

// ---------- rendu ----------
// La note prévue en clair : part des goûts et part du public, puis ce que chaque jeu proche apporte aux goûts
const signe2 = v => (v >= 0 ? "+" : "−") + fmt(Math.abs(v), 2);
const ecart = v => (v.garde < 0.9 ? ` <span class="muted">(compte à ${sur100(v.garde)} % : ${v.apport > 0 ? "nettement mieux" : "nettement moins bien"} noté du public)</span>` : "");
function expliquer(x) {
  const m = mondeDe(x.g), tags = l => l.map(t => `<span class="tag">${esc(t)}</span>`).join(" "), { a } = x, pc = sur100(x.part);
  const ligne = v => `<li><b class="${v.apport >= 0 ? "plus" : "moins"}">${signe2(v.apport)}</b> ${esc(v.title)}, noté <b>${fmt(v.note)}</b>, ressemble à ${sur100(v.s)} %${ecart(v)} ${tags(S.communs[m](x.g, v.i))}</li>`;
  const cites = [...a.plus, ...a.moins, ...(a.proche && ![...a.plus, ...a.moins].some(v => v.i === a.proche.i) ? [a.proche] : [])].filter(v => Math.abs(v.apport) >= 0.03 || (a.proche && v.i === a.proche.i)).sort((v, w) => w.s - v.s), seul = Scoring.pilier(a), autres = a.jeux - cites.reduce((s, v) => s + v.apport, 0);
  const malus = x.malus < -0.03 ? `<li><b class="moins">${signe2(x.malus)}</b> très mal noté par le public</li>` : "";
  return `<div class="expl"><b>Pourquoi ${fmt(x.prevu, 1)} ?</b>
    <p><b>${pc} %</b> tes goûts (<b>${fmt(x.gouts, 1)}</b>) + <b>${100 - pc} %</b> avis du public (<b>${x.public == null ? `${fmt(x.base, 1)}, faute d'avis` : fmt(x.public, 1)}</b>)</p>
    <div class="partBarre"><i style="width:${pc}%"></i></div>
    <p>${a.connu > 0 ? `Le jeu noté le plus proche lui ressemble à ${sur100(a.connu)} %${x.inconnu ? " seulement : Dig connaît mal ce genre chez toi et s'appuie davantage sur le public" : ""}.` : "Aucun de tes jeux notés ne lui ressemble : seul le public compte."}</p>
    ${seul ? `<p>Cette note repose surtout sur <b>${esc(seul.title)}</b> : à prendre avec prudence.</p>` : ""}
    ${cites.length || malus ? `<p>Tes goûts : ${fmt(x.base, 1)} (ta moyenne), puis</p><ul>${malus}${cites.map(ligne).join("")}${Math.abs(autres) >= 0.03 ? `<li><b class="${autres >= 0 ? "plus" : "moins"}">${signe2(autres)}</b> tes autres jeux</li>` : ""}${Math.abs(a.test) >= 0.03 ? `<li><b class="${a.test >= 0 ? "plus" : "moins"}">${signe2(a.test)}</b> ton test d'envie</li>` : ""}</ul>` : ""}</div>`;
}
const resume = g => S.desc.get(g.appid) || g.resume || "";
const sur100 = v => Math.round(v * 100);
function pourquoi(x) {
  if (x.inconnu) return `Terrain inconnu <span class="muted">· ${x.qualite != null ? (x.qualite >= 0.5 ? `mieux noté que ${Math.min(99, sur100(x.qualite))} % des jeux de sa taille` : `moins bien noté que ${Math.min(99, 100 - sur100(x.qualite))} % des jeux de sa taille`) : "pas encore de note"}</span>`;
  // Le jeu noté le PLUS RESSEMBLANT (demande de Gaylor), puis celui qui tire le plus la note dans l'autre sens
  const p = x.a.proche, c = (p.apport >= 0 ? x.a.moins : x.a.plus).find(v => Math.abs(v.apport) >= 0.1), nom = v => `${esc(v.title)} (${fmt(v.note)})`;
  const t = `Comme ${nom(p)}`, seul = Scoring.pilier(x.a);
  return (p.apport >= 0 ? t : `<span class="muted">${t}</span>`) + (c ? ` <span class="muted">· mais aussi ${nom(c)}</span>` : "") + (seul ? ` <span class="muted">· repose surtout sur ${seul.i === p.i ? "lui" : esc(seul.title)}</span>` : "");
}

function carte(x, rang) {
  const g = x.g, i = infoDe(g.id), st = i && i.statut;
  const repli = g.appid ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/header.jpg` : "", img = g.image || repli;
  const note = g.steamdb ? `SteamDB ${fmt(g.steamdb)} %` : g.metacritic ? `Metacritic ${g.metacritic.critic}` : "";
  const avis = g.steamdbN ? `${fmtInt(g.steamdbN)} avis` : "";
  const verdictCls = { "Pour toi": "v1", "À considérer": "v2", "À découvrir": "vd", "Probablement pas": "v3" }[x.verdict] || "v3";
  const liens = g.appid ? `<a href="https://store.steampowered.com/app/${g.appid}/" target="_blank" rel="noopener">Steam</a> · <a href="https://steamdb.info/app/${g.appid}/" target="_blank" rel="noopener">SteamDB</a>`
    : g.article ? `<a href="${esc(g.article)}" target="_blank" rel="noopener">Wikipédia</a>`
    : `<a href="https://store.steampowered.com/search/?term=${encodeURIComponent(g.title)}" target="_blank" rel="noopener">Chercher sur Steam</a>`;
  const bouton = (act, label) => `<button class="act${st === act ? " on" : ""}" data-act="${act}" title="${esc(STATUTS[act] || label)}">${label}</button>`;
  return `<li class="card" data-id="${esc(g.id)}">
    ${rang ? `<span class="rank">${rang}</span>` : ""}
    <div class="thumb${img ? "" : " vide"}${g.pochette ? " pochette" : ""}">${img ? `<img loading="lazy" src="${esc(img)}" alt="" data-repli="${g.image ? esc(repli) : ""}" onerror="imageKo(this)">` : ""}<div class="ph">${esc(g.title[0] || "?")}</div></div>
    <div class="body">
      <div class="title">${esc(g.title)}${S.nouveauxIds.has(g.id) ? ' <span class="badge">nouveau</span>' : ""}${estAdulte(g) ? ' <span class="badge gray">18+</span>' : ""}${st && st !== "fini" ? ` <span class="badge st">${STATUTS[st]}</span>` : ""}${i && i.rejouer ? ` <span class="badge gray">à rejouer · ta note ${fmt(i.note)}/10</span>` : ""}</div>
      <div class="sub">${esc([g.platform + (g.aussiSwitch ? " et Switch" : ""), g.year, dureeTxt(g), note, avis].filter(Boolean).join(" · "))} · <span class="noto">${Scoring.notoriete(g)}</span></div>
      ${(g.editions || []).length ? `<div class="sub">Aussi : ${g.editions.map(e => { const t = esc(e.title) + (e.year ? ` (${e.year})` : "") + (e.steamdb ? `, ${fmt(e.steamdb)} %` : ""); return e.appid ? `<a href="https://store.steampowered.com/app/${e.appid}/" target="_blank" rel="noopener">${t}</a>` : t; }).join(" · ")}</div>` : ""}
      <div class="why">${pourquoi(x)}</div>
      ${resume(g) ? `<div class="desc">${esc(resume(g))}</div>` : ""}
      <details><summary>Détail</summary>
        <div class="detail">
          ${expliquer(x)}
          <div>Avis du public : ${x.qualite != null ? `${note}, mieux que ${sur100(x.qualite)} % des jeux « ${Scoring.notoriete(g)} »` : "pas de note fiable (trop peu d'avis)"}</div>
          <div class="alltags">${g.tags.slice(0, 12).map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>
          <div class="row">${liens} <button class="btn small ghost" data-act="monde">${estAdulte(g) ? "Ranger dans les jeux" : "Ranger dans les 18+"}</button> ${st === "encours" ? bouton("pause", "⏸ En pause") : ""}</div>
        </div>
      </details>
    </div>
    <div class="side">
      <div class="verdictBloc">${x.score != null ? `<div class="scoreS" title="Note que Dig pense que tu lui donnerais">${fmt(x.prevu, 1)}<small>/ 10 prévu</small></div>` : ""}<span class="verdict ${verdictCls}">${x.verdict}</span></div>
      <div class="acts">${bouton("envie", "♡")}${bouton("encours", "▶")}${bouton("fini", "✓")}${bouton("non", "✕")}</div>
    </div>
  </li>`;
}

// Image introuvable : on essaie l'adresse classique de Steam, puis la première lettre du jeu
function imageKo(el) {
  const r = el.dataset.repli;
  if (r) { el.dataset.repli = ""; el.src = r; } else { el.parentNode.classList.add("vide"); el.remove(); }
}

const source = () => S.etat.reglages.source || "nouveaux";   // Explorer montre d'abord ce qu'il n'avait pas déjà repéré
function filtrer(liste, { avecFiltres }) {
  const q = $("#search").value.trim().toLowerCase(), nq = norm(q);
  const caches = $("#fCaches").checked;
  return liste.filter(x => {
    const g = x.g, i = infoDe(g.id);
    if (!caches && ((i && i.statut === "non") || estExclu(g))) return false;
    if (mondeDe(g) !== S.monde) return false;
    if (!avecFiltres) return true;
    const so = source(); if (!q && !(i && i.rejouer) && so !== "tout" && (so === "sheet") !== !!g.repere) return false;
    if (S.plat !== "Tous" && !(S.plat === "Switch" ? /^Switch/.test(g.platform) && !g.ailleurs : g.platform === S.plat)) return false;
    if (q && !norm(g.title).includes(nq) && !g.tags.some(t => t.includes(q))) return false;
    const ft = $("#fTaille").value; if (ft && Scoring.notoriete(g) !== ft) return false;
    const fd = $("#fDuree").value, h = duree(g);
    if (fd && (!h || (fd === "court" && h > 10) || (fd === "moyen" && (h <= 10 || h > 30)) || (fd === "long" && h <= 30))) return false;
    if ($("#fCoop").checked && !estCoop(g)) return false;
    return true;
  });
}

function rendre() {
  calculer();
  // Explorer
  $("#sources").innerHTML = [["nouveaux", "À découvrir"], ["sheet", "Déjà repérés"], ["tout", "Tout"]].map(([v, t]) => `<button class="chip${source() === v ? " on" : ""}" data-source="${v}">${t}</button>`).join("");
  const notes = S.res.filter(x => x.score != null), sansNote = S.res.filter(x => x.score == null);
  // Tri par note : note SteamDB (Metacritic pour les jeux console), utile là où ses notes en disent peu sur ses goûts (jeux adultes…)
  const fTri = $("#fTri").value, date = g => g.releaseDate || g.date || (g.year ? String(g.year) : ""), noteDe = g => g.steamdb || (g.metacritic || {}).critic || 0;
  let liste = fTri === "note" ? filtrer(notes, { avecFiltres: true }).sort((x, y) => noteDe(y.g) - noteDe(x.g))
    : fTri === "inconnu" ? Scoring.ordonner(filtrer(notes, { avecFiltres: true }).filter(x => x.inconnu).map(x => ({ x, score: x.qualite })), y => genreDe(y.x)).map(y => y.x)
    : fTri === "date" ? filtrer(notes, { avecFiltres: true }).sort((x, y) => date(y.g).localeCompare(date(x.g)))
    : null;
  // Tri par défaut, en deux parties (choix de Gaylor) : 20 jeux variés, puis tous les autres par note. Un seul genre filtré : par note, sans sélection
  let parts = null;
  if (!liste) {
    const l = filtrer(notes, { avecFiltres: true }), v = Scoring.ordonner(l, genreDe);
    parts = v.variee >= 20 && v.length > 20;
    liste = [...(parts ? v : l.sort((x, y) => y.score - x.score)), ...filtrer(sansNote, { avecFiltres: true })];
  }
  const titrePart = k => !parts ? "" : k === 0 ? `<li class="jour">Sélection variée <span class="hint">20 jeux : 3 par genre, 2 par jeu dont ils s'inspirent</span></li>` : k === 20 ? `<li class="jour">Tous les autres <span class="hint">par note prévue</span></li>` : "";
  // Une recherche montre aussi les jeux pas encore sortis (Gaylor, 27/12/2026 : « Operation Lovecraft » introuvable ici)
  const nqA = norm($("#search").value), aVenir = nqA.length < 3 ? [] : [...S.avenir.values()].filter(g => mondeDe(g) === S.monde && !S.parId.has(g.id) && norm(g.title).includes(nqA)).sort((x, y) => x.rang - y.rang).slice(0, 12);
  $("#exploAvenir").innerHTML = aVenir.length ? `<h2 class="jour">Pas encore sortis</h2><ol class="avG">${aVenir.map(carteAvenir).join("")}</ol>` : "";
  $("#exploList").innerHTML = liste.slice(0, S.limite).map((x, k) => titrePart(k) + carte(x, k + 1)).join("") || (aVenir.length ? "" : `<li class="empty">Aucun jeu ne correspond.</li>`);
  $("#more").hidden = liste.length <= S.limite;
  $("#exploInfo").textContent = `${liste.length} jeux · ${fTri ? (fTri === "note" ? "classés par note Steam, sans tenir compte de tes goûts" : fTri === "inconnu" ? "sans équivalent parmi tes jeux notés, les mieux notés du public d'abord" : "du plus récent au plus ancien") : `classés par note prévue, d'après tes ${S.nbNotes[S.monde]} jeux ${S.monde === "adultes" ? "18+ " : ""}notés et ton test`}`;

  // Aujourd'hui
  // D'abord les trouvailles du dernier passage du robot, jusqu'au passage suivant ; puis l'ordre des sorties, un titre par jour ; le même jour, les mieux prévus d'abord (demandes de Gaylor)
  const passage = ((S.status || {}).started || "9999").slice(0, 10), trouve = x => (x.g.firstSeen || "") >= passage, dedans = filtrer(S.res.filter(x => x.g.recent), { avecFiltres: false });
  const trouves = dedans.filter(trouve).sort((x, y) => (y.score ?? -1) - (x.score ?? -1)), autreMonde = S.res.filter(x => x.g.recent && trouve(x) && mondeDe(x.g) !== S.monde).length;
  const recents = dedans.filter(x => !trouve(x)).sort((x, y) => date(y.g).localeCompare(date(x.g)) || (y.score ?? -1) - (x.score ?? -1));   // trop peu d'avis pour une note : montrés quand même, en fin de journée
  const nb = dedans.filter(x => S.nouveauxIds.has(x.g.id)).length;
  $("#nouvHint").textContent = nb ? `${nb} nouvelle(s) depuis ta dernière visite` : "rien de nouveau depuis ta dernière visite";
  const jourLocal = n => new Date(Date.now() - n * 864e5).toLocaleDateString("sv-SE");
  const titreJour = d => d === jourLocal(0) ? "Aujourd'hui" : d === jourLocal(1) ? "Hier" : d.length === 10 ? new Date(d + "T12:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }) : "Date inconnue";
  let jourVu = null;
  const ecartes = S.monde === "jeux" && S.horsAlphabet, enTete = trouves.length || autreMonde || ecartes ? `<li class="jour">Trouvés au dernier passage du robot <span class="hint">${trouves.length} jeu${trouves.length > 1 ? "x" : ""}${autreMonde ? ` · ${autreMonde} autre${autreMonde > 1 ? "s" : ""} côté ${S.monde === "adultes" ? "Jeux" : "18+"}` : ""}${ecartes ? ` · ${ecartes} écarté${ecartes > 1 ? "s" : ""}, titre non traduit` : ""}</span></li>` : "";
  $("#nouvList").innerHTML = enTete + trouves.map(x => carte(x)).join("") + recents.slice(0, S.limiteRecents).map(x => { const d = date(x.g), t = d === jourVu ? "" : `<li class="jour">${titreJour(d)}</li>`; jourVu = d; return t + carte(x); }).join("") || (enTete ? "" : `<li class="empty">Le robot n'a pas encore trouvé de sortie récente.</li>`);
  $("#moreRecents").hidden = recents.length <= S.limiteRecents;
  const enCours = S.res.filter(x => mondeDe(x.g) === S.monde).filter(x => { const i = infoDe(x.g.id); return i && (i.statut === "encours" || (i.statut === "pause" && i.reprendre)); });
  $("#blocReprendre").innerHTML = enCours.length ? `<h2>En cours et à reprendre</h2><ol class="list">${enCours.map(x => carte(x)).join("")}</ol>` : "";
  renderRobot(); renderTest();
  renderAttendus(); renderAvenir();

  renderPile(); renderGouts(); Dev.rendre();
  const accueil = S.res.filter(x => x.g.recent && x.score != null && !estAdulte(x.g) && !((infoDe(x.g.id) || {}).statut === "non") && !estExclu(x.g)).sort((x, y) => S.nouveauxIds.has(y.g.id) - S.nouveauxIds.has(x.g.id) || y.score - x.score);
  $("#railJeux").innerHTML = accueil.slice(0, 12).map(x => `<button class="vign large" data-media="jeux"><div class="thumb${x.g.image ? "" : " vide"}">${x.g.image ? `<img loading="lazy" src="${esc(x.g.image)}" alt="" onerror="imageKo(this)">` : ""}<div class="ph">${esc(x.g.title[0] || "?")}</div></div><span class="title">${esc(x.g.title)}</span><span class="sub">${x.g.steamdb ? `<b>${fmt(x.g.steamdb)} %</b> SteamDB` : ""}${x.score != null ? ` <span class="why">◆ ${fmt(x.prevu, 1)}${x.verdict === "Pour toi" ? " Pour toi" : ""}</span>` : ""}</span></button>`).join("");
}

function renderRobot() {
  const st = S.status, el = $("#robotInfo");
  if (!st) { el.textContent = "Le robot n'a pas encore écrit de bilan."; return; }
  const h = Math.round((Date.now() - Date.parse(st.finished)) / 36e5), bad = !st.ok || h > 36;
  el.innerHTML = `<span class="dot ${bad ? "bad" : "good"}"></span> Robot : il y a ${h} h · ${st.new_games_added} nouveau${st.new_games_added > 1 ? "x" : ""} jeu${st.new_games_added > 1 ? "x" : ""}, ${st.sheet_refreshed} notes rafraîchies`
    + (st.catalogue_games ? ` · catalogue : ${fmtInt(st.catalogue_games)} bons jeux tirés de tout Steam` : "")
    + (st.problems && st.problems.length ? ` · <b>${st.problems.map(esc).join(" ; ")}</b>` : "");
}

const mini = (id, titre) => {   // petite image d'une ligne ; à défaut, la première lettre
  const g = S.parId.get(id) || S.avenir.get(id) || { image: (S.etat.jeux[id] || {}).img }, appid = g.appid || (/^s\d+$/.test(id) ? id.slice(1) : ""), repli = appid ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg` : "", img = g.image || repli;
  return `<span class="mini${g.pochette ? " pochette" : ""}"><span>${esc((titre || "?")[0])}</span>${img ? `<img loading="lazy" src="${esc(img)}" alt="" data-repli="${g.image ? esc(repli) : ""}" onerror="imageKo(this)">` : ""}</span>`;
};
const prevuDe = id => { const x = S.parRes && S.parRes.get(id); if (x && x.score != null) return x; const e = x && S.estimer[S.monde] && S.estimer[S.monde](x.g); return e ? { ...e, partiel: true } : null; };
function ligne(id, extra = "") {
  const i = infoDe(id), g = S.parId.get(id), b = S.finisBase.get(id), x = prevuDe(id);
  const titre = (g && g.title) || (b && b.title) || (i && i.t);
  return `<li class="lrow" data-id="${esc(id)}"><span class="jeuL">${mini(id, titre)}<span>${esc(titre)}${i && i.rejouer ? ` <span class="muted">ta note ${fmt(i.note)}</span>` : ""}</span></span><span class="lacts">${x ? `<b class="noteP" title="Note prévue${x.partiel ? ", sans avis du public" : ""}">${x.partiel ? "~" : ""}${fmt(x.prevu, 1)}</b>` : ""}${extra}</span></li>`;
}

// ---------- Jeux à venir ----------
const JOUR = 864e5, isoJour = (n = 0) => new Date(Date.now() + n * JOUR).toLocaleDateString("sv-SE");
async function chargerAvenir() {
  const d = await charger("data/avenir_games.json", null); if (!d) return;
  for (const c of d.games) {
    const g = { ...c, id: idDe(c.title, c.appid), platform: "PC", tags: Scoring.normTags(c.tags.map(t => d.tags[t]).filter(Boolean)), image: c.img && (c.appid ? "https://shared.akamai.steamstatic.com/store_item_assets/" + c.img : c.img), pochette: !c.appid };
    if (!S.avenir.has(g.id)) S.avenir.set(g.id, g);
  }
  let change = false;   // date annoncée ou repoussée depuis la dernière visite : retenue, car un jeu sorti quitte ce fichier
  for (const [id, e] of Object.entries(S.etat.jeux)) { const g = e.statut === "attendu" && S.avenir.get(id); if (g && ((g.date || null) !== (e.d || null) || (g.p || null) !== (e.p || null))) { S.etat.jeux[id] = { ...e, d: g.date || null, p: g.p || null, maj: Date.now() }; change = true; } }
  if (change) sauver();
  rendre();
}
const infosAttendu = id => { const g = S.avenir.get(id), e = S.etat.jeux[id] || {}; return g || { id, title: titreDe(id), date: e.d, p: e.p, image: e.img }; };
const estSorti = g => !!g.date && g.date <= isoJour() || !S.avenir.has(g.id) && !!(S.parId.get(g.id) || {}).recent;
const cleDate = g => g.date ? g.date + ({ j: 0, m: 1, t: 2, a: 3 }[g.p] || 0) : "9999";   // « le 31 » avant « en mars », avant « 1er trimestre »
const attendus = () => Object.keys(S.etat.jeux).filter(id => S.etat.jeux[id].statut === "attendu" && mondeId(id) === S.monde).map(id => ({ ...infosAttendu(id), id })).sort((x, y) => cleDate(x).localeCompare(cleDate(y)));
// Sort dans moins d'un mois : date au jour près, ou mois annoncé qui commence d'ici là ; « 1er trimestre » ou « en 2027 » sont trop vagues
function bientot(g) {
  if (!g.date || g.p === "a" || g.p === "t") return false;
  return (g.p === "m" ? g.date.slice(0, 8) + "01" : g.date) <= new Date(Date.now() + 31 * JOUR).toLocaleDateString("sv-SE");
}
function dateAvenir(g) {
  if (estSorti(g)) return "sorti";
  if (!g.date) return "date inconnue";
  const d = new Date(g.date + "T12:00"), an = d.getFullYear();
  if (g.p === "a") return `en ${an}`;
  if (g.p === "t") return `${["1er", "2e", "3e", "4e"][Math.floor(d.getMonth() / 3)]} trimestre ${an}`;
  if (g.p === "m") return d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  const n = Math.round((d - new Date(isoJour() + "T12:00")) / JOUR);
  return `${d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", ...(n > 300 ? { year: "numeric" } : {}) }).replace(/^1 /, "1er ")} · ${n === 1 ? "demain" : `dans ${n} jours`}`;
}
function carteAvenir(g) {
  const i = infoDe(g.id), on = i && i.statut === "attendu", e = g.tags && g.tags.length && S.estimer[S.monde] ? S.estimer[S.monde](g) : null, lien = g.appid ? `https://store.steampowered.com/app/${g.appid}/` : g.article;
  return `<li class="av${on ? " on" : ""}" data-id="${esc(g.id)}"><a class="thumb${g.pochette ? " pochette" : ""}" ${lien ? `href="${esc(lien)}" target="_blank" rel="noopener"` : ""}>${g.image ? `<img loading="lazy" src="${esc(g.image)}" alt="" onerror="imageKo(this)">` : ""}<span class="ph">${esc(g.title[0] || "?")}</span></a>
    <div class="avT"><b>${esc(g.title)}</b><div class="dateA">${dateAvenir(g)}</div>
      <div class="sub">${[(g.plat || []).join(", "), g.rang <= 100 ? `n° ${g.rang} des plus attendus` : "", e ? `<span title="D'après tes goûts seulement : personne ne l'a encore noté">~${fmt(e.prevu, 1)} prévu</span>` : ""].filter(Boolean).join(" · ")}</div>
      ${g.r ? `<div class="desc">${esc(g.r)}</div>` : ""}</div>
    <button class="btn small ${on ? "" : "ghost"}" data-act="attendu" aria-pressed="${!!on}">${on ? "★ Je l'attends" : "☆ J'attends"}</button>${on && (lieDev(g.id) || typeof i.note === "number") ? `<button class="btn small ghost" data-act="noter">${typeof i.note === "number" ? `★ ${fmt(i.note)}/10` : "☆ Noter"}</button>` : ""}</li>`;
}
function renderAvenir() {
  if (!$("#avenir").classList.contains("on")) return;
  const a = S.av, j = isoJour(), q = norm(a.q), suivis = attendus(), ids = new Set(suivis.map(g => g.id));
  const tous = [...S.avenir.values()].filter(g => mondeDe(g) === S.monde && !(g.date && g.date < j)), ok = g => (!a.plat || (g.plat || []).includes(a.plat)) && (!q || norm(g.title).includes(q));
  $("#avVues").innerHTML = [["attendus", "Les plus attendus"], ["calendrier", "Calendrier"], ["moi", `J'attends${suivis.length ? ` ${suivis.length}` : ""}`]].map(([v, t]) => `<button data-av="${v}" class="${a.vue === v ? "on" : ""}" aria-pressed="${a.vue === v}">${t}</button>`).join("");
  $("#avPlats").innerHTML = [["", "Toutes"], ["PC", "PC"], ["Switch 2", "Switch 2"], ["PS5", "PS5"], ["Xbox", "Xbox"]].map(([v, t]) => `<button class="chip${a.plat === v ? " on" : ""}" data-avplat="${v}">${t}</button>`).join("");
  let l = a.vue === "moi" ? suivis.filter(ok) : tous.filter(ok), html = "";
  const connus = S.monde === "adultes" ? 5150 : 300;   // le calendrier ne montre que les plus attendus, sauf demande
  if (a.vue === "attendus") l.sort((x, y) => x.rang - y.rang);
  else { if (a.vue === "calendrier" && !a.tout && !q) l = l.filter(g => g.rang <= connus || ids.has(g.id)); l.sort((x, y) => cleDate(x).localeCompare(cleDate(y)) || (x.rang || 0) - (y.rang || 0)); }
  const titre = g => { if (estSorti(g)) return "Déjà sortis"; if (!g.date) return "Sans date"; const d = new Date(g.date + "T12:00"); return g.p === "a" ? `Courant ${d.getFullYear()}` : g.p === "t" ? dateAvenir(g).replace(/^./, c => c.toUpperCase()) : d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }).replace(/^./, c => c.toUpperCase()); };
  if (a.vue === "attendus") html = `<ol class="avG">${l.slice(0, a.limite).map(carteAvenir).join("")}</ol>`;
  else { const gr = new Map(); for (const g of l.slice(0, a.limite)) { const t = titre(g); gr.has(t) ? gr.get(t).push(g) : gr.set(t, [g]); } html = [...gr].map(([t, x]) => `<h2 class="jour">${t}</h2><ol class="avG">${x.map(carteAvenir).join("")}</ol>`).join(""); }
  $("#avListe").innerHTML = l.length ? html : `<p class="empty">${!S.avenir.size ? "Le robot n'a pas encore rempli cette liste." : a.vue === "moi" ? "Tu n'attends encore aucun jeu. Clique sur « ☆ J'attends »." : "Aucun jeu ne correspond."}</p>`;
  $("#avInfo").innerHTML = a.vue === "attendus" ? "Classés d'après les listes de souhaits de Steam ; les jeux console, d'après les vues de leur page Wikipédia." : a.vue === "calendrier" && !q ? `${a.tout ? "Tous les jeux connus de Dig" : `Les ${S.monde === "adultes" ? 150 : 300} plus attendus`} · <button class="lien" data-avtout>${a.tout ? "seulement les plus attendus" : "voir aussi les moins connus"}</button>` : "";
  $("#moreAvenir").hidden = l.length <= a.limite;
}
// Aujourd'hui : ceux qu'il attend et qui sont sortis, puis ceux qui sortent dans moins d'un mois (rien sinon ; tous dans « À venir » > J'attends)
function renderAttendus() {
  const l = attendus(), sortis = l.filter(estSorti), suite = l.filter(g => !estSorti(g) && bientot(g)), b = (act, t, id) => `<button class="btn small ghost" data-act="${act}">${t}</button>`;
  $("#sortisAttendus").innerHTML = sortis.length ? `<div class="bloc"><h2>Tu les attendais, ils sont sortis</h2><ul class="plain">${sortis.map(g => ligne(g.id, b("encours", "▶ Commencer") + b("envie", "♡ Plus tard") + b("attendu", "Retirer"))).join("")}</ul></div>` : "";
  $("#blocAttendus").hidden = !suite.length;
  $("#upcoming").innerHTML = suite.map(g => ligne(g.id, `<span class="meta">${dateAvenir(g)}</span>`)).join("");
}

// ---------- Mes goûts ----------
const signe1 = v => (v >= 0.05 ? "+" : v <= -0.05 ? "−" : "") + fmt(Math.abs(v), 1);
const teinte = (v, max) => `color-mix(in oklab, var(${v < 0 ? "--acc" : "--gem"}) ${Math.round(100 * Math.min(1, Math.abs(v) / (0.75 * max)))}%, #7d736b)`;   // gris au milieu : ni aimé ni évité
const familleDe = t => S.familles.get(t) || "divers";
// Jeux et réponses au test derrière un tag
function detailTag(x) {
  const jeux = [...x.jeux].sort((a, b) => b.note - a.note);
  return `<p>${jeux.map(j => `<span class="puce">${esc(j.title)} <b>${fmt(j.note)}</b></span>`).join("") || "Aucun jeu noté avec ce tag."}</p>
      ${x.envies.length ? `<p class="sub">Test : ${x.envies.length} réponse${x.envies.length > 1 ? "s" : ""}, envie moyenne ${fmt(x.envies.reduce((s, e) => s + e.note, 0) / x.envies.length, 1)}/10</p>` : ""}
      <button class="btn small ghost" data-voirtag="${esc(x.tag)}">Voir les jeux avec ce tag</button>`;
}
const nbTag = x => x.jeux.length ? `${x.jeux.length} jeu${x.jeux.length > 1 ? "x" : ""}, moy. ${fmt(x.moyenne, 1)}${x.envies.length ? ` · test ${x.envies.length}` : ""}` : `test ${x.envies.length}`;
const ligneTag = (x, max) => `<li><details><summary><span class="gTag">${esc(x.tag)}</span><span class="gBarre"><i class="${x.gout < 0 ? "moins" : "plus"}" style="width:${Math.round(50 * Math.abs(x.gout) / max)}%"></i></span><b class="gVal ${x.gout < 0 ? "moins" : "plus"}">${signe1(x.gout)}</b><span class="gNb">${nbTag(x)}</span></summary>${detailTag(x)}</details></li>`;
// Une bulle par tag : position = goût, taille = nombre de jeux ; écartées à la verticale pour ne pas se recouvrir
function essaim(l, max, nb = nbTag, ouvert = S.tagOuvert) {   // aussi utilisé par gouts.js
  const L = 480, m = 18, X = v => L / 2 + (L / 2 - m) * v / max, poses = [];
  for (const x of [...l].sort((a, b) => b.jeux.length + b.envies.length / 2 - a.jeux.length - a.envies.length / 2)) {
    const r = Math.min(15, 3.5 + 1.35 * Math.sqrt(x.jeux.length + x.envies.length / 2)), cx = X(x.gout);
    let y = 0;
    for (let k = 0; k < 800; k++) { y = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 1.5; if (poses.every(p => (p.cx - cx) ** 2 + (p.y - y) ** 2 >= (p.r + r + 1.5) ** 2)) break; }
    poses.push({ x, cx, y, r });
  }
  const h = Math.max(26, ...poses.map(p => Math.abs(p.y) + p.r + 3));
  return `<svg class="essaim" viewBox="0 ${-h} ${L} ${2 * h}" role="img" aria-label="Tes goûts, du moins aimé à gauche au préféré à droite"><line x1="${L / 2}" x2="${L / 2}" y1="${-h}" y2="${h}"/>${poses.map(p => `<circle cx="${p.cx.toFixed(1)}" cy="${p.y}" r="${p.r.toFixed(1)}" style="fill:${teinte(p.x.gout, max)}" class="${ouvert === p.x.tag ? "on" : ""}" data-gtag="${esc(p.x.tag)}" data-lu="${esc(`${p.x.nom || p.x.tag} : ${signe1(p.x.gout)} · ${nb(p.x)}`)}"/>`).join("")}</svg>`;
}
function renderGouts() {
  if (!$("#gouts").classList.contains("on")) return;   // calculé seulement quand l'onglet est ouvert
  const notes = notesActuelles().filter(n => mondeId(n.id) === S.monde), envies = enviesActuelles().filter(e => mondeId(e.id) === S.monde);
  const q = $("#searchTags").value.trim().toLowerCase(), tri = $("#triTags").value, min = q ? 1 : 3, familles = tri === "familles" && !q;
  const l = Scoring.goutsParTag(notes, envies).filter(x => x.jeux.length + x.envies.length >= min && (!q || x.tag.includes(q)))
    .sort(tri === "moins" ? (x, y) => x.gout - y.gout : tri === "nombre" ? (x, y) => y.jeux.length - x.jeux.length || y.gout - x.gout : (x, y) => y.gout - x.gout);
  const max = Math.max(0.5, ...l.map(x => Math.abs(x.gout)));
  $("#goutsInfo").textContent = notes.length + envies.length ? `${l.length} tags · d'après ${notes.length} jeux${S.monde === "adultes" ? " 18+" : ""} notés${envies.length ? ` et ${envies.length} réponse${envies.length > 1 ? "s" : ""} au test` : ""}` : "";
  $("#goutsFam").innerHTML = familles && l.length ? parFamille(l, max) : "";
  const vide = `<li class="empty">${notes.length + envies.length ? "Aucun tag ne correspond." : "Note d'abord quelques jeux (✓)."}</li>`;
  $("#goutsList").innerHTML = familles && l.length ? "" : l.slice(0, S.limiteTags).map(x => ligneTag(x, max)).join("") || vide;
  $("#moreTags").hidden = familles || l.length <= S.limiteTags;
}
function parFamille(l, max) {
  const fam = (S.taxo.familles || []).filter(f => !["divers", "adulte"].includes(f.cle)).map(f => ({ ...f, l: l.filter(x => familleDe(x.tag) === f.cle) })).filter(f => f.l.length);
  // Portrait : le tag préféré et le moins aimé de chaque famille qui décrit le jeu lui-même
  const parle = fam.filter(f => f.cle !== "social"), pic = s => parle.map(f => { const s5 = f.l.filter(x => x.jeux.length + x.envies.length / 2 >= 5); return { f, x: s > 0 ? s5[0] : s5[s5.length - 1] }; }).filter(o => o.x && o.x.gout * s >= 0.1);   // 5 jeux au moins
  const bande = (titre, li) => li.length ? `<div class="portrait"><h3>${titre}</h3><div class="tuiles">${li.map(({ f, x }) => `<button class="tuile" data-gtag="${esc(x.tag)}" style="--t:${teinte(x.gout, max)}"><small>${f.icone} ${esc(f.nom)}</small><b>${esc(x.tag)}</b><span>${signe1(x.gout)}</span></button>`).join("")}</div></div>` : "";
  const puce = x => `<button class="gPuce${S.tagOuvert === x.tag ? " on" : ""}" data-gtag="${esc(x.tag)}"><i style="background:${teinte(x.gout, max)}"></i>${esc(x.tag)} <b>${signe1(x.gout)}</b></button>`;
  return bande("Ton jeu idéal", pic(1)) + bande("Ce qui te plaît le moins", pic(-1)) + `<div class="familles">${fam.map(f => {
    const plus = f.l.filter(x => x.gout >= 0.05).slice(0, 5), moins = f.l.filter(x => x.gout <= -0.05).slice(-3).reverse(), ouvert = f.l.find(x => x.tag === S.tagOuvert), tout = S.famOuverte === f.cle;
    return `<section class="famille" data-fam="${f.cle}"><h3>${f.icone} ${esc(f.nom)} <span class="hint">${f.l.length} tags</span></h3>${essaim(f.l, max)}
      <div class="axeG"><span>moins aimé</span><span class="lu"></span><span>préféré</span></div>
      ${plus.length ? `<div class="gPuces">${plus.map(puce).join("")}</div>` : ""}${moins.length ? `<div class="gPuces">${moins.map(puce).join("")}</div>` : ""}
      ${ouvert ? `<div class="gDetail"><h4>${esc(ouvert.tag)} <span class="hint">${signe1(ouvert.gout)} · ${nbTag(ouvert)}</span></h4>${detailTag(ouvert)}</div>` : ""}
      <button class="lien" data-famtout="${f.cle}">${tout ? "Réduire" : `Voir les ${f.l.length} tags`}</button>${tout ? `<ul class="gouts">${f.l.map(x => ligneTag(x, max)).join("")}</ul>` : ""}</section>`; }).join("")}</div>`;
}

// Mes jeux (refait le 26/12/2026, demande de Gaylor) : mêmes vues et mêmes cartes que Mes séries, Mes films… « À jouer » = envies + à rejouer + attendus déjà sortis
function listesPile() {
  const ids = Object.keys(S.etat.jeux).filter(id => mondeId(id) === S.monde), de = (...st) => ids.filter(id => st.includes((infoDe(id) || {}).statut));
  const score = new Map(), pour = id => { if (!score.has(id)) score.set(id, (prevuDe(id) || {}).score ?? -1); return score.get(id); }, tri = l => l.sort((x, y) => pour(y) - pour(x));   // demande de Gaylor
  const rejouer = ids.filter(id => { const i = infoDe(id); return i && i.rejouer && (i.statut === "fini" || i.statut === "envie"); });
  const finis = notesActuelles().filter(p => (p.statut === "fini" || p.rejouer && p.statut === "envie") && mondeId(p.id) === S.monde);
  return { jouer: tri([...new Set([...de("envie"), ...rejouer, ...attendus().filter(estSorti).map(g => g.id)])]), cours: [...de("encours"), ...de("pause")], finis, ecartes: tri(de("non")) };
}
const bJ = (act, l, plein, plus = "") => `<button class="btn small ${plein ? "" : "ghost"}" data-act="${act}" ${plus}>${l}</button>`;
// Jeu Steam aussi suivi dans « En développement » : même carte, avec les versions
const lieDev = id => S.lies.get(id);
const estAJouer = id => { const i = infoDe(id) || {}; return i.statut === "envie" || !!i.rejouer && i.statut === "fini" || i.statut === "attendu" && estSorti(infosAttendu(id)); };
function quitterAJouer(id) {   // joué ou retiré depuis « En développement » ; rend de quoi annuler
  if (!estAJouer(id)) return null;
  const i = infoDe(id), avant = S.etat.jeux[id] ? { ...S.etat.jeux[id] } : undefined;
  S.etat.jeux[id] = { ...i, statut: typeof i.note === "number" ? "fini" : null, rejouer: false, t: titreDe(id), maj: Date.now() }; sauver(); rendre();
  return () => { restaurer(id, avant); sauver(); rendre(); };
}
function noterSteam(id, n) { const st = (infoDe(id) || {}).statut; changer(id, { statut: ["encours", "pause", "attendu"].includes(st) ? st : "fini", note: n }, `${titreDe(id)} noté ${n}/10`); }
function boutonsJeu(id) {
  const x = lieDev(id), joue = x && estAJouer(id) ? Dev.bt("ajour", x.v ? `✓ Joué à la ${esc(Dev.vTxt(x.v[0]))}` : "✓ J'y ai joué") : "";
  return boutonsSteam(id).replace("</button>", "</button>" + joue.replaceAll("$", "$$$$"));
}
function boutonsSteam(id) {
  const i = infoDe(id) || {}, note = bJ(i.statut === "encours" || i.statut === "pause" ? "noter" : "fini", typeof i.note === "number" ? `★ ${fmt(i.note)}/10` : "☆ Noter");
  if (i.statut === "encours") return bJ("fini", "✓ Fini", true) + bJ("pause", "⏸ Pause");
  if (i.statut === "pause") return bJ("encours", "▶ Reprendre", true) + bJ("fini", "✓ Fini") + note + `<label class="toggle"><input type="checkbox" data-reprendre ${i.reprendre ? "checked" : ""}> à reprendre</label>`;
  if (i.rejouer) return bJ("encours", "▶ Reprendre", true) + bJ("rejouer", "Retirer");
  if (i.statut === "envie") return bJ("encours", "▶ Commencer", true) + bJ("fini", "✓ Fini") + bJ("envie", "Retirer");
  if (i.statut === "attendu") return estSorti(infosAttendu(id)) ? bJ("encours", "▶ Commencer", true) + bJ("fini", "✓ Fini") + bJ("attendu", "Retirer") : (lieDev(id) || typeof i.note === "number" ? bJ("noter", typeof i.note === "number" ? `★ ${fmt(i.note)}/10` : "☆ Noter") : "") + bJ("attendu", "Ne plus attendre");   // pas sorti, mais il y joue déjà
  if (i.statut === "non") return bJ("non", "Rétablir");
  if (i.statut === "fini" || typeof i.note === "number") return note + bJ("rejouer", "↻ Rejouer", false, 'title="Il revient dans À jouer et Explorer, ta note reste"');
  return bJ("envie", "♡ Envie") + bJ("encours", "▶ Commencer") + bJ("fini", "✓ Fini") + bJ("non", "✕", false, 'title="Pas pour moi" aria-label="Pas pour moi"');
}
const badgesJeu = id => { const i = infoDe(id) || {}, x = lieDev(id); return (x ? ` <span class="badge gray">en développement</span>${x.neuf ? ` <span class="badge st">${x.neuf === "maj" ? "mis à jour" : "nouvelle version"}</span>` : ""}` : "") + (i.rejouer ? ` <span class="badge st">à rejouer</span>` : "") + (i.statut === "pause" ? ` <span class="badge gray">en pause</span>` : i.statut === "attendu" && estSorti(infosAttendu(id)) ? ` <span class="badge st">sorti</span>` : ""); };
const imageJeu = id => { const g = S.parId.get(id) || infosAttendu(id), a = g.appid || (/^s\d+$/.test(id) ? id.slice(1) : ""), repli = a ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${a}/header.jpg` : "", u = g.image || repli; return (u ? `<img loading="lazy" src="${esc(u)}" alt="" data-repli="${g.image ? esc(repli) : ""}" onerror="imageKo(this)">` : "") + `<span class="ph">${esc(titreDe(id)[0] || "?")}</span>`; };
const infosJeu = id => { const g = S.parId.get(id) || {}; return [g.platform && g.platform + (g.aussiSwitch ? " et Switch" : ""), g.year, g.title && dureeTxt(g), g.steamdb ? `SteamDB ${fmt(g.steamdb)} %` : g.metacritic ? `Metacritic ${g.metacritic.critic}` : ""].filter(Boolean).join(" · "); };
const blocPrevu = e => (e ? `<div class="scoreS" title="Note prévue${e.partiel ? ", sans avis du public" : ""}">${e.partiel ? "~" : ""}${fmt(e.prevu, 1)}<small>prévu</small></div>` : "");
function carteJeu(id, p) {   // p : jeu fini, avec sa note et ce que Dig aurait deviné
  const i = infoDe(id) || {}, x = p ? p.est : prevuDe(id), r = !p && S.parRes.get(id), n = p ? p.note : i.note, g = S.parId.get(id) || {};
  return `<li class="card cs cj" data-id="${esc(id)}"${lieDev(id) ? ` data-did="${esc(lieDev(id).id)}"` : ""}><button class="thumb ouvreD${g.pochette ? " pochette" : ""}" data-pfiche aria-label="Fiche de ${esc(titreDe(id))}">${imageJeu(id)}</button>
    <div class="body"><div class="tete"><button class="titreS" data-pfiche>${esc(titreDe(id))}${badgesJeu(id)}</button>${p ? `<div class="scoreS">★ ${fmt(n)}<small>${x ? `prévu ${x.partiel ? "~" : ""}${fmt(x.prevu, 1)}` : "ta note"}</small></div>` : blocPrevu(x)}</div>
      <div class="sub">${esc(infosJeu(id))}</div>${lieDev(id) ? `<div class="sub">${Dev.etatV(lieDev(id))}</div>` : ""}${!p && typeof n === "number" ? `<div class="sub">Ta note : ★ ${fmt(n)}/10</div>` : ""}${r && r.score != null ? `<div class="sub">${pourquoi(r)}</div>` : ""}${p && Math.abs(p.ecart) >= 0.5 ? `<div class="sub"><span class="${p.ecart > 0 ? "plus" : "moins"}">${p.ecart > 0 ? "Sous-estimé" : "Surestimé"} par Dig</span></div>` : ""}
      <div class="actsS">${boutonsJeu(id)}<button class="btn small ghost plusS" data-pfiche aria-label="Plus">⋯</button></div></div></li>`;
}
// Fiche d'un jeu : grande image, résumé, calcul de la note prévue
function ficheJeu(id) {
  const dlg = $("#ficheDlg"), haut = dlg.open ? dlg.scrollTop : 0, g = S.parId.get(id), r = S.parRes.get(id), i = infoDe(id) || {}, p = S.finisBase.get(id), a = g && g.appid || (/^s\d+$/.test(id) ? id.slice(1) : "");
  const fini = (i.statut === "fini" || !r) && typeof (i.note ?? (p && p.note)) === "number", e = fini && S.estimer[S.monde] ? S.estimer[S.monde]({ ...(g || {}), id, tags: (g || p || i).tags || [] }) : null, res = g ? resume(g) : "", tags = ((g || p || {}).tags || []).slice(0, 12);
  const cite = l => l.slice(0, 2).map(y => `<li><b class="${y.apport >= 0 ? "plus" : "moins"}">${signe2(y.apport)}</b> ${esc(y.title)}, noté ${fmt(y.note)}</li>`).join("");
  $("#ficheCorps").innerHTML = `<div class="ficheD" data-id="${esc(id)}"${lieDev(id) ? ` data-did="${esc(lieDev(id).id)}"` : ""} data-fj><div class="grandeD jeu">${imageJeu(id)}</div><div class="tete"><h3>${esc(titreDe(id))}${badgesJeu(id)}</h3>${blocPrevu(e || prevuDe(id))}</div>
    <div class="sub">${esc(infosJeu(id))}${a ? ` · <a class="lien" href="https://store.steampowered.com/app/${+a}/" target="_blank" rel="noopener">Steam</a> · <a class="lien" href="https://steamdb.info/app/${+a}/" target="_blank" rel="noopener">SteamDB</a>` : g && g.article ? ` · <a class="lien" href="${esc(g.article)}" target="_blank" rel="noopener">Wikipédia</a>` : ""}</div>
    ${lieDev(id) ? `<p>${Dev.etatV(lieDev(id))}</p>` : ""}${typeof (i.note ?? (p && p.note)) === "number" ? `<p>Ta note : <b>★ ${fmt(i.note ?? p.note)}/10</b></p>` : ""}${res ? `<p class="texteD">${esc(res)}</p>` : ""}${tags.length ? `<div class="alltags">${tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
    ${mondeId(id) === "adultes" && (["encours", "pause", "fini"].includes(i.statut) || typeof (i.note ?? (p && p.note)) === "number") ? Captures.bande(id) : ""}<div class="lacts">${boutonsJeu(id)}${fini ? bJ("supprimer", "✕", false, 'title="Retirer de mes jeux" aria-label="Retirer de mes jeux"') : ""}${g ? bJ("monde", estAdulte(g) ? "Ranger dans les jeux" : "Ranger dans les 18+") : ""}</div>
    ${r && r.score != null && !fini ? expliquer(r) : e ? `<div class="expl"><b>Ce que Dig aurait deviné sans ta note : ${e.partiel ? "~" : ""}${fmt(e.prevu, 1)}</b><p>${sur100(e.part)} % tes goûts (${fmt(e.gouts, 1)}) + ${100 - sur100(e.part)} % avis du public (${e.public == null ? "inconnu" : fmt(e.public, 1)})</p><ul>${cite(e.a.plus)}${cite(e.a.moins)}</ul></div>` : ""}</div>`;
  if (!dlg.open) dlg.showModal(); dlg.scrollTop = haut; Captures.peupler();
}
function renderPile() {
  const pd = S.monde === "adultes" ? Dev.pourPile() : { aj: [], lies: new Map() }, dev = pd.aj; S.lies = pd.lies;
  const l = listesPile(), v = S.pile.vue, q = norm($("#searchPile").value), ok = t => !q || norm(t).includes(q);
  $("#nbPile").textContent = l.jouer.length + dev.length + l.cours.length || "";
  $("#pileVues").innerHTML = [["jouer", "À jouer"], ["cours", "En cours"], ["finis", "Finis"], ["ecartes", "Écartés"]].map(([c, t]) => `<button data-pvue="${c}" class="${c === v ? "on" : ""}" aria-pressed="${c === v}">${t} ${l[c].length + (c === "jouer" ? dev.length : 0)}</button>`).join("");
  $("#triPile").hidden = v !== "finis";
  const aRejouer = id => !!(infoDe(id) || {}).rejouer, nbR = l.jouer.filter(aRejouer).length;
  const choix = [["neuf", "Envies", l.jouer.length - nbR], ["rejouer", "À rejouer", nbR], ["dev", "En développement", dev.length + l.jouer.filter(lieDev).length]].filter(c => c[2]), filtre = choix.length > 1 && choix.some(c => c[0] === S.pile.filtre) ? S.pile.filtre : "";
  $("#pileFiltres").innerHTML = v === "jouer" && choix.length > 1 ? [["", "Tout"], ...choix].map(([c, t]) => `<button class="chip${filtre === c ? " on" : ""}" data-pfiltre="${c}">${t}</button>`).join("") : "";
  let cartes, n, info = "";
  if (v === "finis") {
    const tous = l.finis.map(p => ({ ...p, est: S.estimer[S.monde] ? S.estimer[S.monde]({ ...(S.parId.get(p.id) || {}), id: p.id, tags: p.tags }) : null }));
    const rn = Scoring.centiles(tous.map(p => p.note)), re = Scoring.centiles(tous.map(p => (p.est ? p.est.score : 0)));
    for (const p of tous) p.ecart = p.est ? rn(p.note) - re(p.est.score) : 0;   // + : mieux noté que ce que le système prévoyait
    const t = $("#triFinis").value, f = tous.filter(p => ok(p.title)).sort(t === "estime" ? (x, y) => (y.est ? y.est.score : -1) - (x.est ? x.est.score : -1) : t === "ecart" ? (x, y) => Math.abs(y.ecart) - Math.abs(x.ecart) : (x, y) => y.note - x.note);
    n = f.length; cartes = f.slice(0, S.pile.limite).map(p => carteJeu(p.id, p));
    info = `${n} jeux${S.monde === "adultes" ? " 18+" : ""} · moyenne ${fmt(f.reduce((s, p) => s + p.note, 0) / (n || 1), 1)} · « prévu » : ce que Dig aurait deviné sans ta note, « ~ » sans avis du public`;
  } else {
    const f = l[v].filter(id => ok(titreDe(id)) && (v !== "jouer" || !filtre || (filtre === "dev" ? lieDev(id) : aRejouer(id) === (filtre === "rejouer"))));
    const d = v === "jouer" && (!filtre || filtre === "dev") ? dev.filter(x => ok(x.titre)) : [];   // en développement d'abord : sans note prévue, ils finiraient tout en bas
    n = d.length + f.length; cartes = [...d.map(Dev.carteAJ), ...f.slice(0, Math.max(0, S.pile.limite - d.length)).map(id => carteJeu(id))];
    if (v === "jouer") info = "Tes envies, les jeux à rejouer et ceux que tu attendais et qui sont sortis, par note prévue." + (dev.length ? " Les jeux en développement passent devant : ils n'ont pas de note prévue." : "");
  }
  $("#pileInfo").textContent = info;
  $("#pileListe").innerHTML = n ? `<ol class="list grilleS">${cartes.join("")}</ol>` : `<p class="empty">${q ? "Aucun jeu à ce nom." : { jouer: "Rien à jouer. Touche ♡ sur un jeu d'Explorer ou d'Aujourd'hui.", cours: "Aucun jeu en cours.", finis: "Aucun jeu fini.", ecartes: "Aucun jeu écarté." }[v]}</p>`;
  $("#morePile").hidden = n <= S.pile.limite;
  const o = $("#ficheCorps [data-fj]"); if (o && $("#ficheDlg").open) ficheJeu(o.dataset.id);
}

// ---------- actions ----------
let annuler = null;
function toast(msg, undo) {
  const t = $("#toast");
  t.innerHTML = esc(msg) + (undo ? ' <button class="lien" id="undo">Annuler</button>' : "");
  t.classList.add("on");
  annuler = undo || null;
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("on"), 5000);
}
$("#toast").addEventListener("click", e => {
  if (e.target.id === "undo" && annuler) { annuler(); annuler = null; $("#toast").classList.remove("on"); }
});

function titreDe(id) { const g = S.parId.get(id) || S.avenir.get(id), i = infoDe(id), b = S.finisBase.get(id); return (g && g.title) || (b && b.title) || (i && i.t) || id; }

function changer(id, maj, msg) {
  const avant = S.etat.jeux[id] ? { ...S.etat.jeux[id] } : undefined, yEtait = estAJouer(id);
  const base = infoDe(id) || {};
  S.etat.jeux[id] = { ...base, ...maj, t: titreDe(id), maj: Date.now() };
  delete S.etat.jeux[id].supprime;
  if (maj.statut === "encours" && !base.scoreDepart && S.parRes && S.parRes.get(id)) S.etat.jeux[id].scoreDepart = S.parRes.get(id).score;
  const rangAvant = topIds(), remettre = yEtait && !estAJouer(id) ? Dev.oublierAJ(id) : null;   // son double « En développement » quitte aussi « À jouer »
  sauver(); rendre();
  const bouges = [...topIds()].filter(x => !rangAvant.has(x)).length;
  toast(msg + (typeof maj.note === "number" && bouges ? ` · ${bouges} jeu(x) ont bougé dans ton top 20` : ""), () => {
    if (remettre) remettre();
    restaurer(id, avant);
    sauver(); rendre();
  });
}
// Annulation : remet l'état d'avant, horodaté maintenant pour que la synchro le propage
function restaurer(id, avant) {
  const b = S.finisBase.get(id);
  S.etat.jeux[id] = avant ? { ...avant, maj: Date.now() }
    : b ? { t: b.title, statut: "fini", note: b.note, maj: Date.now() }
    : { t: titreDe(id), statut: null, maj: Date.now() };
}
function topIds() {
  const notes = S.res.filter(x => x.score != null);
  return new Set(Scoring.ordonner(filtrer(notes, { avecFiltres: false }), genreDe).slice(0, 20).map(x => x.g.id));
}

function action(id, act) {
  const i = infoDe(id);
  if (act === "monde") {
    const g = S.parId.get(id); if (!g) return;
    const vers = estAdulte(g) ? "jeux" : "adultes";
    S.etat.reglages.mondes = { ...S.etat.reglages.mondes, [id]: vers }; S.etat.reglages.maj = Date.now(); sauver(); rendre();
    return toast(`${g.title} : rangé dans ${vers === "adultes" ? "les 18+" : "les jeux"}`);
  }
  if (act === "fini") return demanderNote(id);
  if (act === "noter") return demanderNote(id, true);   // note sans changer le statut
  if (act === "rejouer") {   // jeu fini à continuer ou recommencer : de retour dans Explorer, sa note reste dans ses goûts
    const on = !i.rejouer; return changer(id, { statut: "fini", rejouer: on }, on ? `${titreDe(id)} est de retour dans Explorer, ta note ${fmt(i.note)}/10 est gardée` : `${titreDe(id)} : plus à rejouer`);
  }
  if (i && i.rejouer && (act === "non" || i.statut === act)) return changer(id, { statut: "fini", rejouer: act !== "non" }, `${titreDe(id)} : ${act === "non" ? "plus à rejouer" : "statut retiré, toujours à rejouer"}`);   // sa note n'est jamais perdue
  if (act === "supprimer") {
    const avant = S.etat.jeux[id] ? { ...S.etat.jeux[id] } : undefined;
    S.etat.jeux[id] = { t: titreDe(id), supprime: true, maj: Date.now() }; sauver(); rendre();
    return toast(`${titreDe(id)} retiré de tes jeux`, () => {
      restaurer(id, avant);
      sauver(); rendre();
    });
  }
  if (act === "attendu" && !(i && i.statut === act)) { const g = S.avenir.get(id) || {}; return changer(id, { statut: act, d: g.date || null, p: g.p || null, img: g.image || null }, `${titreDe(id)} : tu l'attends`); }
  if (i && i.statut === act) return changer(id, { statut: null }, `${titreDe(id)} : statut retiré`);
  changer(id, { statut: act }, `${titreDe(id)} → ${STATUTS[act]}`);
}

// Repères de notation : on note le plaisir pris, pas la qualité « objective ». À partir de 8, un jeu guide les suggestions.
const REPERES = {
  10: ["Inoubliable", "Un de mes jeux préférés, toutes époques confondues."],
  9: ["Exceptionnel", "Il m'a marqué et j'y repense encore."],
  8: ["Excellent", "Un vrai coup de cœur, que je recommande sans hésiter."],
  7: ["Très bon", "Beaucoup de plaisir, mais pas l'élan pour tout finir."],
  6: ["Bon", "De vraies qualités, mais pas mon style."],
  5: ["Mitigé", "Je n'ai pas été convaincu."],
  4: ["Décevant", "Quelques bonnes idées, trop peu de plaisir."],
  3: ["Laborieux", "Je me suis plus forcé qu'amusé."],
  2: ["Pénible", "Presque rien ne m'a plu."],
  1: ["Raté", "Je regrette le temps passé dessus."],
  0: ["À fuir", "Rien à sauver."],
};
// Jeux déjà notés n+1, n et n-1 (sans le jeu en cours), les derniers notés d'abord
function comparables(id, n, liste) {
  const notes = liste || notesActuelles().filter(x => x.id !== id && mondeId(x.id) === mondeId(id)).reverse()
    .sort((a, b) => ((S.etat.jeux[b.id] || {}).maj || 0) - ((S.etat.jeux[a.id] || {}).maj || 0));
  return [n + 1, n, n - 1].filter(v => v >= 0 && v <= 10).map(v => ({ v, jeux: notes.filter(x => Math.round(x.note) === v) }));
}
function aideNote(id, n, liste) {
  if (n == null) return `<ul class="echelle">${Object.keys(REPERES).reverse().map(v => `<li><b>${v}</b><span><strong>${REPERES[v][0]}</strong> ${REPERES[v][1]}</span></li>`).join("")}</ul>`;
  const puces = l => l.map(x => `<span class="puce">${esc(x.title)}${x.statut === "pause" ? " ⏸" : ""}</span>`).join("");
  return `<p class="repere"><strong>${n} · ${REPERES[n][0]}</strong><br>${REPERES[n][1]}</p>` +
    comparables(id, n, liste).map(({ v, jeux }) => `<section class="cmp${v === n ? " ici" : ""}"><h4>Tes ${v} <small>${jeux.length}</small></h4>` +
      (jeux.length ? `<div class="puces">${puces(jeux.slice(0, jeux.length > 9 ? 8 : 9))}</div>` + (jeux.length > 9 ? `<details><summary>Voir les ${jeux.length - 8} autres</summary><div class="puces">${puces(jeux.slice(8))}</div></details>` : "")
        : `<p class="meta">Aucun jeu pour l'instant.</p>`) + `</section>`).join("");
}

function demanderNote(id, garderStatut = false, autre = null) {   // autre : note d'un autre média {titre, note, notes, ok}
  const dlg = $("#noteDlg"), i = autre || infoDe(id);
  let choix = null;
  const choisir = n => {
    choix = n;
    $$("#noteBtns .nbtn").forEach(b => { const on = +b.dataset.n === n; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
    $("#noteAide").innerHTML = aideNote(id, n, autre && autre.notes);
    $("#noteAide").scrollTop = 0;
    $("#noteOk").disabled = n == null;
    $("#noteOk").textContent = n == null ? "Choisis une note" : `Enregistrer ${n}/10`;
  };
  $("#noteTitle").textContent = `Quelle note pour ${autre ? autre.titre : titreDe(id)} ?`;
  $("#noteBtns").innerHTML = Array.from({ length: 11 }, (_, n) => `<button type="button" data-n="${n}" class="nbtn" title="${REPERES[n][0]}">${n}</button>`).join("");
  $("#noteBtns").onclick = e => { const b = e.target.closest("[data-n]"); if (b) choisir(+b.dataset.n); };
  choisir(i && typeof i.note === "number" ? Math.round(i.note) : null);
  dlg.returnValue = "";
  dlg.onclose = () => {
    if (dlg.returnValue === "ok" && choix != null) autre ? autre.ok(choix) : changer(id, garderStatut ? { note: choix } : { statut: "fini", note: choix, reprendre: false, rejouer: false }, `${titreDe(id)} noté ${choix}/10${garderStatut && (infoDe(id) || {}).statut === "pause" ? ", toujours en pause" : ""}`);
  };
  dlg.showModal();
}

document.addEventListener("click", e => {
  const b = e.target.closest("[data-act]");
  if (!b) return;
  const holder = b.closest("[data-id]");
  if (holder) action(holder.dataset.id, b.dataset.act);
});
document.addEventListener("change", e => {
  if (e.target.matches("[data-reprendre]")) {
    const id = e.target.closest("[data-id]").dataset.id;
    changer(id, { reprendre: e.target.checked }, e.target.checked ? `${titreDe(id)} : à reprendre` : `${titreDe(id)} : plus à reprendre`);
  }
});

// Toucher à côté d'une fiche ou de la recherche la ferme, seulement si le geste COMMENCE et finit dehors : un texte surligné jusqu'au dehors ne ferme rien
let gesteDehors = false;
const dehors = e => { const d = e.target; if (d.id !== "ficheDlg" && d.id !== "rechDlg") return false; const r = d.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };
document.addEventListener("pointerdown", e => { gesteDehors = dehors(e); });
document.addEventListener("click", e => { if (gesteDehors && dehors(e)) e.target.close(); gesteDehors = false; });

// ---------- recherches récentes (demande de Gaylor) ----------
// La fenêtre de recherche, commune aux médias, s'ouvre toujours vide ; dessous, les dernières recherches de cet onglet (18+ à part), sur cet appareil seulement
const Recherches = (() => {
  const CLE = "pioche.recherches", MAX = 8;
  const lire = () => { try { return JSON.parse(localStorage.getItem(CLE)) || {}; } catch { return {}; } }, ecrire = o => { try { localStorage.setItem(CLE, JSON.stringify(o)); } catch {} };
  const ou = () => { const m = $("#rechDlg").dataset.m, M = { mangas: Mangas, livres: Livres }[m]; return m + (M ? M.D.monde : ""); };
  let choisi = false;
  function retenir(t) { t = t.trim(); if (t.length < 2) return; const o = lire(), k = ou(); o[k] = [t, ...(o[k] || []).filter(x => x.toLowerCase() !== t.toLowerCase())].slice(0, MAX); ecrire(o); }
  function montrer() {
    const l = $("#rechTxt").value.trim() ? [] : lire()[ou()] || [];
    $("#rechRec").innerHTML = l.length ? `<h4>Recherches récentes <button type="button" class="lien" data-rec-vide>Effacer</button></h4><div class="chips">${l.map(t => `<button type="button" class="chip" data-rec="${esc(t)}">${esc(t)}</button>`).join("")}</div>` : "";
  }
  function init() {
    const dlg = $("#rechDlg"), txt = $("#rechTxt");
    new MutationObserver(() => { if (dlg.open) { choisi = false; montrer(); } }).observe(dlg, { attributes: true, attributeFilter: ["open"] });
    dlg.addEventListener("close", () => { if (dlg.open) return; if (!choisi && $("#rechRes .resu")) retenir(txt.value); txt.value = ""; $("#rechRes").innerHTML = $("#rechRec").innerHTML = ""; });
    txt.addEventListener("input", () => { choisi = false; montrer(); });
    dlg.addEventListener("click", e => {
      const r = e.target.closest("[data-rec]"), c = e.target.closest(".resu");
      if (r) { txt.value = r.dataset.rec; txt.dispatchEvent(new Event("input", { bubbles: true })); txt.focus(); }
      else if (e.target.closest("[data-rec-vide]")) { const o = lire(); delete o[ou()]; ecrire(o); montrer(); txt.focus(); }
      else if (c) { choisi = true; retenir(c.firstElementChild.firstChild.textContent); }   // le titre choisi, plus parlant que « harr »
    }, true);
  }
  return { init, effacer: () => { try { localStorage.removeItem(CLE); } catch {} } };
})();

// ---------- navigation et filtres ----------
function choisirMedia(m) {
  document.body.dataset.media = m;
  $$("#medias button").forEach(b => b.classList.toggle("on", b.dataset.media === m));
  try { sessionStorage.setItem("pioche.media", m); } catch {}
  $("#rechBtn span").textContent = { films: " Rechercher un film", animes: " Rechercher un animé", mangas: " Rechercher un manga", livres: " Rechercher un livre" }[m] || " Rechercher une série";
  chargerDescriptions();
  scrollTo(0, 0);
}
document.addEventListener("click", e => { const b = e.target.closest("[data-media]"); if (b && b !== document.body) choisirMedia(b.dataset.media); });
$("#searchTags").addEventListener("input", () => { S.limiteTags = 30; renderGouts(); });
$("#triTags").addEventListener("change", () => { S.limiteTags = 30; renderGouts(); });
$("#goutsFam").addEventListener("click", e => {
  const t = e.target.closest("[data-gtag]"), f = e.target.closest("[data-famtout]"); if (!t && !f) return;
  if (f) S.famOuverte = S.famOuverte === f.dataset.famtout ? "" : f.dataset.famtout;
  else S.tagOuvert = S.tagOuvert === t.dataset.gtag ? "" : t.dataset.gtag;
  renderGouts();
  if (t && t.closest(".portrait") && S.tagOuvert) $(`#goutsFam [data-fam="${familleDe(S.tagOuvert)}"]`).scrollIntoView({ block: "center", behavior: "smooth" });
});
$("#goutsFam").addEventListener("pointerover", e => { const c = e.target.closest("circle"), s = e.target.closest(".famille"); if (s) s.querySelector(".lu").textContent = c ? c.dataset.lu : ""; });
$("#avenir").addEventListener("click", e => {
  const v = e.target.closest("[data-av]"), p = e.target.closest("[data-avplat]"), t = e.target.closest("[data-avtout]"); if (!v && !p && !t && e.target.id !== "moreAvenir") return;
  if (e.target.id === "moreAvenir") S.av.limite += 48; else { S.av.limite = 48; if (v) S.av.vue = v.dataset.av; if (p) S.av.plat = p.dataset.avplat; if (t) S.av.tout = !S.av.tout; }
  renderAvenir();
});
$("#avCherche").addEventListener("input", e => { S.av.q = e.target.value; S.av.limite = 48; renderAvenir(); });
$("#moreTags").addEventListener("click", () => { S.limiteTags += 60; renderGouts(); });
$("#goutsList").addEventListener("click", e => {
  const b = e.target.closest("[data-voirtag]"); if (!b) return;
  $("#search").value = b.dataset.voirtag; S.limite = PAS; $('#tabs [data-tab="explorer"]').click(); rendre(); scrollTo(0, 0);
});
$("#mondes").addEventListener("click", e => {
  const b = e.target.closest("[data-monde]"); if (!b) return;
  S.monde = b.dataset.monde; S.limite = PAS; S.limiteRecents = 40; $$("#mondes button").forEach(x => x.classList.toggle("on", x === b)); rendre();
});
$("#tabs").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  $$("#tabs button").forEach(x => x.classList.toggle("on", x === b));
  $$(".tab").forEach(t => t.classList.toggle("on", t.id === b.dataset.tab));
  renderGouts(); renderAvenir(); Dev.rendre();
});
$("#platforms").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  S.plat = b.dataset.p; $$("#platforms button").forEach(x => x.classList.toggle("on", x === b)); S.limite = PAS; rendre();
});
for (const id of ["search", "fTri", "fTaille", "fDuree", "fCoop", "fCaches"])
  $("#" + id).addEventListener(id === "search" ? "input" : "change", () => { S.limite = PAS; rendre(); });
$("#sources").addEventListener("click", e => { const b = e.target.closest("[data-source]"); if (!b) return; S.etat.reglages.source = b.dataset.source; S.etat.reglages.maj = Date.now(); S.limite = PAS; sauver(); rendre(); });
$("#exclus").addEventListener("change", e => { S.etat.reglages.exclus = e.target.value; S.etat.reglages.maj = Date.now(); sauver(); rendre(); });
$("#cloudBtn").addEventListener("click", async () => {
  try {
    if (!S.pret && dejaConnecte()) return;   // la connexion enregistrée est en train de revenir toute seule
    const m = await chargerNuage();
    if (m.NU.user) { if (confirm("Te déconnecter ? Tes statuts restent sur cet appareil.")) m.deconnecter(); }
    else m.connecter();
  } catch (e) { toast("Synchro indisponible : " + (e.message || e)); }
});
$("#searchPile").addEventListener("input", () => { S.pile.limite = 48; renderPile(); });
$("#pile").addEventListener("click", e => {
  const v = e.target.closest("[data-pvue]"), f = e.target.closest("[data-pfiltre]"), c = e.target.closest("[data-pfiche]");
  if (c) return ficheJeu(c.closest("[data-id]").dataset.id);
  if (e.target.id === "morePile") { S.pile.limite += 48; return renderPile(); }
  if (!v && !f) return; S.pile.limite = 48; if (v) S.pile.vue = v.dataset.pvue; if (f) S.pile.filtre = f.dataset.pfiltre; renderPile();
});
$("#triFinis").addEventListener("change", renderPile);
$("#moreRecents").addEventListener("click", () => { S.limiteRecents += 40; rendre(); });
$("#more").addEventListener("click", () => { S.limite += PAS; rendre(); });

$("#addGame").addEventListener("click", () => { $("#addForm").reset(); choixAjout = null; forcerAjout = false; $("#addProches").innerHTML = ""; $("#addDlg").showModal(); });
// Un nom inconnu n'est pas ajouté tel quel : on propose les jeux qui y ressemblent, ou de confirmer le nom exact
let choixAjout = null, forcerAjout = false;
$("#addName").addEventListener("input", () => { choixAjout = null; forcerAjout = false; $("#addProches").innerHTML = ""; });
$("#addProches").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.id) { choixAjout = b.dataset.id; $("#addName").value = titreDe(choixAjout); } else forcerAjout = true;
  $$("#addProches button").forEach(x => x.classList.toggle("on", x === b));
});
const baseNommee = nom => [...S.finisBase.values()].find(p => norm(p.title) === norm(nom) || norm(p.court) === norm(nom));
$("#addForm").addEventListener("submit", e => {
  if (e.submitter && e.submitter.value !== "ok") return;
  const nom = $("#addName").value.trim();
  if (choixAjout || forcerAjout || trouver(nom) || baseNommee(nom)) return;
  e.preventDefault();
  const l = proches(nom);
  $("#addProches").innerHTML = `<p class="meta">${l.length ? "Quel jeu veux-tu dire ?" : "Pioche ne connaît pas ce nom. Vérifie qu'il est complet, sans faute."}</p><div class="puces">`
    + l.map(g => `<button type="button" class="chip" data-id="${esc(g.id)}">${esc(g.title)}</button>`).join("")
    + `<button type="button" class="chip">« ${esc(nom)} » est le nom exact</button></div>`;
});
$("#addDlg").addEventListener("close", () => {
  if ($("#addDlg").returnValue !== "ok") return;
  const nom = $("#addName").value.trim(); if (!nom) return;
  const g = choixAjout ? S.parId.get(choixAjout) : trouver(nom), base = choixAjout ? S.finisBase.get(choixAjout) : baseNommee(nom);
  const id = choixAjout || (g ? g.id : base ? base.id : idDe(nom));
  const statut = $("#addStatut").value, note = parseInt($("#addNote").value, 10);
  const maj = { statut, t: g ? g.title : base ? base.title : nom };
  if (["fini", "pause"].includes(statut) && !isNaN(note)) maj.note = note;
  if (!g && !base && $("#addTags").value.trim()) maj.tags = Scoring.normTags($("#addTags").value);
  changer(id, maj, `${maj.t} ajouté (${STATUTS[statut]})`);
});

// ---------- test d'envie (à l'aveugle : ni score, ni avis, ni ressemblance) ----------
const TEST_N = 100;
const test = () => S.etat.reglages.test || null;
const testRestants = t => t.ids.filter(id => t.n[id] == null && S.parId.has(id) && mondeId(id) === S.monde);
const testNotes = t => Object.entries(t.n).filter(([id, v]) => v > 0 && mondeId(id) === S.monde).length;
function garderTest(t) { S.etat.reglages.test = t; S.etat.reglages.maj = Date.now(); sauver(); renderTest(); }
function renderTest() {
  const t = test(), el = $("#testInfo"), reste = t && testRestants(t).length;
  el.innerHTML = !t ? `<div><b>Test à l'aveugle</b><br><span class="muted">${TEST_N} jeux, une note de 1 à 10 selon ton envie d'y jouer. Tu peux t'arrêter et reprendre quand tu veux.</span></div><button class="btn" data-test="ouvrir">Commencer</button>`
    : reste ? `<div><b>Test à l'aveugle</b> · ${testNotes(t)} notés, ${reste} restants</div><button class="btn" data-test="ouvrir">Reprendre</button><button class="btn ghost" data-test="fichier">Télécharger mes réponses</button>`
    : `<div><b>${testNotes(t)} envies notées</b> <span class="muted">· elles ajustent tes scores. La suite porte surtout sur les jeux que Dig place tout en haut.</span></div><button class="btn ghost" data-test="plus">Noter 30 jeux de plus</button>`;
}
function montrerTest() {
  const t = test(), id = testRestants(t)[0], faits = Object.keys(t.n).filter(x => mondeId(x) === S.monde).length, total = t.ids.filter(x => mondeId(x) === S.monde).length;
  if (!id) {
    $("#testCorps").innerHTML = `<h3>C'est fini, merci !</h3><p>${testNotes(t)} jeux notés. Tes scores sont déjà à jour.</p>`; return;
  }
  const g = S.parId.get(id), infos = [g.platform, g.year, dureeTxt(g), estCoop(g) ? "coop" : ""].filter(Boolean).join(" · ");
  $("#testCorps").innerHTML = `<div class="sub">${faits + 1} sur ${total}</div><progress max="${total}" value="${faits}"></progress>
    ${g.image ? `<img src="${esc(g.image)}" alt="" onerror="this.remove()">` : ""}<h3>${esc(g.title)}</h3><div class="sub">${esc(infos)}</div>${resume(g) ? `<p>${esc(resume(g))}</p>` : ""}
    <div class="alltags">${g.tags.slice(0, 12).map(x => `<span class="tag">${esc(x)}</span>`).join("")}</div>
    ${g.appid ? `<p class="sub"><a href="https://store.steampowered.com/app/${g.appid}/" target="_blank" rel="noopener">Bande-annonce et description sur Steam</a></p>` : ""}
    <p><b>As-tu envie d'y jouer ?</b> <span class="muted">1 = pas du tout, 10 = tout de suite</span></p>
    <div class="notesTest">${Array.from({ length: 10 }, (_, k) => `<button data-test="note" data-v="${k + 1}">${k + 1}</button>`).join("")}</div>
    <div class="row"><button class="btn small ghost" data-test="retour"${faits ? "" : " disabled"}>← Précédent</button><button class="btn small ghost" data-test="note" data-v="0">Déjà joué ou sans avis</button></div>`;
}
function actionTest(quoi, v) {
  if (quoi === "ouvrir" || quoi === "plus") {
    const t = test() || { ids: [], n: {}, ordre: [] }, vus = new Set(t.ids);
    if (!t.ids.length || quoi === "plus") garderTest({ ...t, ids: [...t.ids, ...Scoring[quoi === "plus" ? "tirerHaut" : "tirerTest"](filtrer(S.res, { avecFiltres: false }).filter(x => !infoDe(x.g.id) && !vus.has(x.g.id) && (quoi !== "plus" || !x.g.repere)), quoi === "plus" ? 30 : TEST_N)] });
    montrerTest(); if (!$("#testDlg").open) $("#testDlg").showModal();
  } else if (quoi === "fichier") $("#exportBtn").click();
  else {
    const t = structuredClone(test());
    if (quoi === "retour") { const k = t.ordre.findLastIndex(x => mondeId(x) === S.monde); if (k >= 0) delete t.n[t.ordre.splice(k, 1)[0]]; }
    else { const id = testRestants(t)[0]; if (!id) return; t.n[id] = +v; t.ordre.push(id); }
    garderTest(t); montrerTest();
  }
}
document.addEventListener("click", e => { const b = e.target.closest("[data-test]"); if (b) actionTest(b.dataset.test, b.dataset.v); });
document.addEventListener("keydown", e => { if ($("#testDlg").open && /^[0-9]$/.test(e.key) && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) actionTest("note", e.key === "0" ? 10 : +e.key); });

const sauvegarde = () => JSON.stringify({ ...S.etat, base: lireBase() });
$("#exportBtn").addEventListener("click", () => {
  const a = document.createElement("a"), u = URL.createObjectURL(new Blob([sauvegarde()], { type: "application/json" }));
  a.href = u; a.download = `pioche-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(u), 5000); toast("Sauvegarde téléchargée");
});
async function importer(texte) {
  let e; try { e = JSON.parse(texte); if (!e.jeux && !e.dig) throw 0; } catch { return toast("Ce fichier n'est pas une sauvegarde valide"); }
  if (e.dig) {   // listes des autres médias : directement dans le compte, le robot les lit de là
    try {
      const m = await chargerNuage();
      if (!m.NU.user) return toast("Connecte-toi d'abord (bouton en haut), puis recommence");
      for (const [media, titres] of Object.entries(e.dig)) await m.ecrireListe(media, titres);
      toast(`Liste enregistrée dans ton compte : ${Object.values(e.dig).flat().length} titres`);
    } catch (x) { toast("Liste non enregistrée : " + (x.message || x)); }
  }
  if (!e.jeux) return;
  for (const j of Object.values(e.jeux)) j.maj = Date.now();
  S.etat.jeux = { ...S.etat.jeux, ...e.jeux };   // complète l'état : un jeu absent de la sauvegarde n'est pas effacé
  if (e.reglages) S.etat.reglages = { ...e.reglages, maj: Date.now() };
  sauver();
  if (Array.isArray(e.base) && e.base.length && !lireBase()) { ecrireBase(e.base); return location.reload(); }
  rendre(); toast("Sauvegarde restaurée");
}
$("#testDlg").addEventListener("close", rendre);   // les scores tiennent compte des nouvelles réponses
$("#importBtn").addEventListener("click", () => $("#importFichier").click());
$("#importFichier").addEventListener("change", async e => { const f = e.target.files[0]; e.target.value = ""; if (f) importer(await f.text()); });

let media0 = "accueil"; try { media0 = sessionStorage.getItem("pioche.media") || media0; } catch {}
if (dejaConnecte()) { $("#cloudBtn").textContent = "Connexion…"; import("./nuage.js?v=05d0ef4d").then(m => m.prechauffer()).catch(() => {}); }   // sans attendre les données des jeux
choisirMedia(media0); Series.init(); Animes.init(); Films.init(); Mangas.init(); Livres.init(); Dev.init(); Captures.init(); MesGouts.init(); Recherches.init();
$("#rechBtn").addEventListener("click", () => ({ films: Films, animes: Animes, mangas: Mangas, livres: Livres }[document.body.dataset.media] || Series).ouvrirRecherche());
init();

// Nouvelle version en ligne. À l'ouverture et au retour au premier plan, l'appli se recharge seule (installée sur le téléphone, elle reste en mémoire
// des jours). Pendant l'utilisation, elle vérifie chaque minute et propose un bandeau, sans jamais recharger d'elle-même (demande de Gaylor, 27/12/2026 :
// il ne savait pas quand une mise à jour était en ligne). En bas de page : la version affichée, sa date et ce qu'elle change (`versionner.py "texte"`).
const Version = {
  empreintes: html => (html.match(/\?v=\w+/g) || []).join(),
  occupe: () => Captures.occupe() || !!document.querySelector("dialog[open]") || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || ""),
  note: doc => { const m = doc.querySelector('meta[name="nouveaute"]'), [quand, ...t] = (m ? m.content : "").split(" | "); return { quand, texte: t.join(" | ") }; },
  ici: () => Version.empreintes([...document.querySelectorAll('link[rel="stylesheet"], script[src]')].map(e => e.getAttribute("href") || e.getAttribute("src")).join(" ")),
  pied(etat) {
    const n = Version.note(document);
    $("#version").innerHTML = `Version du ${esc(n.quand)} : ${esc(n.texte)}<br>${esc(etat)} · <button class="lien" id="versionVoir">Vérifier</button>`;
  },
  async recharger() { try { await fetch(location.href.split("#")[0], { cache: "reload" }); } catch {} location.reload(); },   // remplace aussi la page gardée par le navigateur
  async verifier(seule) {   // seule : le rechargement automatique est permis
    let html = "";
    try { const r = await fetch("./", { cache: "no-store" }); if (r.ok) html = await r.text(); } catch {}
    const neuve = Version.empreintes(html), heure = new Date().toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    if (!neuve) return Version.pied("Vérification impossible, pas de réseau");
    if (neuve === Version.ici()) { $("#nouvelle").hidden = true; return Version.pied(`À jour, vérifié à ${heure}`); }
    Version.pied("Une version plus récente est en ligne");
    let tente = false; try { tente = sessionStorage.getItem("pioche.version") === neuve; } catch { tente = true; }
    if (seule && !tente && !Version.occupe()) { sessionStorage.setItem("pioche.version", neuve); return Version.recharger(); }   // une seule tentative par version : jamais de boucle
    const n = Version.note(new DOMParser().parseFromString(html, "text/html")); $("#nouvelleTxt").textContent = n.texte ? `Mise à jour en ligne : ${n.texte}` : "Mise à jour en ligne"; $("#nouvelle").hidden = false;
  },
  init() {
    Version.pied("Vérification…");
    try { const v = Version.ici(), avant = localStorage.getItem("pioche.vu"); localStorage.setItem("pioche.vu", v); if (avant && avant !== v) toast(`Dig est à jour : ${Version.note(document).texte}`); } catch {}
    $("#nouvelleOk").addEventListener("click", Version.recharger);
    $("#version").addEventListener("click", e => { if (e.target.id === "versionVoir") Version.verifier(false); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) Version.verifier(true); });
    setInterval(() => { if (!document.hidden) Version.verifier(false); }, 60000);
    Version.verifier(true);
  }
};
Version.init();
