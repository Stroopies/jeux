/* Le Worker : tient le moteur, les fichiers publics et la copie locale. La page ne reçoit que des listes d'identifiants et des cartes. Aucun titre dans la console. */
import "./garde.js";
import { creerMoteur } from "./calcul/moteur.js";
import * as Coffre from "./coffre.js";

/** Contenu 18+ éteint sur cet appareil (la page le dit en ouvrant le Worker). Ses fichiers et documents ne sont plus lus, même dans notre copie ; rien n'est effacé.
   Seule exception : `adultes_games` (fichier public), lu ici pour RECONNAÎTRE les jeux 18+ parmi les sorties Steam et les écarter ; aucun de ses titres ne sort du Worker. */
const SANS18 = self.name === "sans18", lisible = nom => !SANS18 || !/^(manga18_|dev_|capture)/.test(nom), E = creerMoteur({ sans18: SANS18 }), FACULTATIFS = ["affiches"] /* pas encore écrit par le robot, ou en panne : les bannières restent */, PUBLICS = [...E.FICHIERS, ...(SANS18 ? [] : ["adultes_descriptions"]), "descriptions", ...FACULTATIFS], paquets = {}, versions = {}, etat = { copie: null, reseau: null, publics: 0, rates: [] };
let minuteur = 0, bouge = 0, tour = 0;
const dire = () => { bouge++; clearTimeout(minuteur); minuteur = setTimeout(() => postMessage({ evt: "donnees", v: bouge }), 120); };
const degonfler = async gz => JSON.parse(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).text());

// ---------- catalogues privés : un catalogue n'entre dans le moteur qu'entier (avec ses étiquettes, et ses deux parties) ----------
const PARTIES = { serie: ["serie"], anime: ["anime"], film: ["film"], manga: ["manga", "manga18"], livre: ["livre", "bd"], dev: ["dev"] }, avecThemes = d => d === "manga" || d === "livre";
function assembler(doc) {
  const [un, deux] = PARTIES[doc], P = n => { const c = paquets[n + "_catalogue"], t = paquets[n + "_themes"]; if (!c) return null; return t ? c.map(k => ({ ...k, th: (t.th[k.id] || []).map(i => t.noms[i]) })) : c; };
  const a = P(un); if (!a) return; if (avecThemes(doc) && !paquets[un + "_themes"]) return;
  E.nuage(doc, "catalogue", [...a, ...((deux && P(deux)) || [])]); dire();
}
const docDe = nom => { const m = /^(serie|anime|film|manga18|manga|livre|bd|dev)_(catalogue|themes)$/.exec(nom); return m && { doc: m[1] === "manga18" ? "manga" : m[1] === "bd" ? "livre" : m[1] }; };
async function paquet({ nom, maj, noms, nb, gz }, garder = true) {
  if (!lisible(nom)) return;
  const g = tour, d = await degonfler(gz); if (g !== tour) return;   // effacé entre-temps : on n'y revient pas
  versions[nom] = { maj, noms, nb };
  const p = docDe(nom); if (p) { paquets[nom] = d; assembler(p.doc); } else indexer(nom, d);
  if (garder) await Coffre.garder("p:" + nom, { nom, maj, noms, nb, gz });
}
// ---------- index de recherche ----------
const tas = {};   // morceaux d'un même index
function indexer(nom, d) {
  let m; if (m = /^(serie|anime|film|manga|manga18)_index$/.exec(nom)) E.index(m[1], d);
  else if (m = /^(manga|manga18)_noms\d+$/.exec(nom)) E.index(m[1], null, tas[m[1]] = { ...(tas[m[1]] || {}), ...d });
  else if (m = /^(livre|bd)_index\d+$/.exec(nom)) { const t = tas["i" + m[1]] = { ...(tas["i" + m[1]] || {}), ...d }; E.index(m[1], Object.entries(t).sort((a, b) => b[1][6] - a[1][6])); }
  else if (m = /^(livre|bd)_noms\d+$/.exec(nom)) E.index(m[1], null, tas["n" + m[1]] = { ...(tas["n" + m[1]] || {}), ...d });
  else if (m = /^(manga|manga18)_tags$/.exec(nom)) E.etiquettes(m[1], d);
  else if (m = /^(livre|bd)_fiches\d+$/.exec(nom)) { lots[nom] = d; }
}
const lots = {}, TABLE = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = t => { let c = 0xFFFFFFFF; for (const o of new TextEncoder().encode(t)) c = TABLE[(c ^ o) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

// ---------- fichiers publics : la copie d'abord, le réseau ensuite ----------
async function publics(racine) {
  etat.rates = []; let neufs = 0;
  await Promise.all(PUBLICS.map(async n => {
    try {
      const r = await fetch(`${racine}${n}.json`, { cache: "no-cache" }); if (!r.ok) throw 0;
      const t = await r.text(); if (versions["f:" + n] === t.length + ":" + (r.headers.get("etag") || t.slice(0, 200))) return;
      E.fichier(n, JSON.parse(t)); versions["f:" + n] = t.length + ":" + (r.headers.get("etag") || t.slice(0, 200)); neufs++; await Coffre.garder("f:" + n, { t, e: versions["f:" + n], le: Date.now() }); dire();
    } catch { if (!FACULTATIFS.includes(n)) etat.rates.push(n); }
  }));
  etat.reseau = Date.now(); etat.publics = PUBLICS.length - etat.rates.length; return { neufs, rates: etat.rates.length };
}
const tranches = {};
const cmd = {
  /** bandeau large d'un jeu Steam, sans titre (« library_hero », 1920 x 620), pour le haut de la fiche. "" = aucun, pas encore récolté, ou hors ligne. Jeux normaux seulement : rien ne dit que cette image est tout public */
  async bandeauSteam({ racine, appid, monde }) {
    const n = +appid; if (!n || monde !== "normal") return ""; const h = (Math.floor(n / 10) % 256).toString(16).padStart(2, "0"), c = "b/" + h;
    tranches[c] ||= fetch(`${racine}bandeaux_steam/${h}.json`).then(r => r.ok ? r.json() : {}).catch(() => { delete tranches[c]; return {}; }); const x = (await tranches[c])[n], N = "library_hero.jpg"; if (typeof x !== "string" || !/^=?[\w./-]*$/.test(x) || !x || x.includes("..")) return "";
    return `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${n}/${x === "=" ? N : x[0] === "=" ? x.slice(1) : /\.\w+$/.test(x) ? x : x + "/" + N}`;
  },
  /** captures officielles d'un jeu Steam : une petite tranche, lue à l'ouverture d'une fiche. Côté normal, jamais le dossier 18+. [] = aucune, pas encore récoltées, ou hors ligne */
  async capturesSteam({ racine, appid, monde }) {
    const n = +appid, h = (Math.floor(n / 10) % 256).toString(16).padStart(2, "0"), RAC = "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/"; if (!n || !["normal", "18"].includes(monde) || SANS18 && monde === "18") return [];
    for (const d of monde === "18" ? ["a", "n"] : ["n"]) { const c = d + "/" + h; tranches[c] ||= fetch(`${racine}captures_steam/${c}.json`).then(r => r.ok ? r.json() : {}).catch(() => { delete tranches[c]; return {}; }); const l = (await tranches[c])[n];
      if (l) return l.split(" ").filter(x => /^[\w./-]+$/.test(x) && !x.includes("..")).map(x => { const f = /^[0-9a-f]{40}$/.test(x) ? `ss_${x}.jpg` : x, u = RAC + n + "/" + f, r = /(^|\/)ss_[0-9a-f]{40}\.jpg$/.test(f); return { mini: r ? u.replace(/\.jpg$/, ".600x338.jpg") : u, grand: r ? u.replace(/\.jpg$/, ".1920x1080.jpg") : u, brut: u }; }); }   // deux formes d'adresse chez Steam ; `brut` = l'original, si une taille réduite manque
    return [];
  },
  /** ce que la v1 a laissé sur l'appareil (lu par la page), puis notre copie. Rend la main dès que la copie est montrable */
  async ouvrir({ local }) {
    const cles = await Coffre.cles(); for (const c of cles) {
      if (SANS18 && /^(p:(manga18_|dev_)|d:(dev|captures):|m:|f:adultes_descriptions$)/.test(c)) continue;
      const v = await Coffre.lire(c); if (!v) continue;
      try { if (c.startsWith("f:")) { E.fichier(c.slice(2), JSON.parse(v.t)); versions[c] = v.e; etat.copie = Math.max(etat.copie || 0, v.le); } else if (c.startsWith("p:")) await paquet(v, false); else if (c.startsWith("d:")) { const [, doc, quoi] = c.split(":"); recevoir(doc, quoi, v.v); etat.copie = Math.max(etat.copie || 0, v.le); } } catch { /* copie abîmée : le réseau la remplacera */ }
    }
    if (local) { E.etat(local.etat); if (local.base.length) E.base(local.base); E.attente(local.attente); }
    dire(); return { copie: etat.copie, cles: cles.length };
  },
  publics: ({ racine }) => publics(racine),
  /** un document du compte : liste | robot | etat d'un média, ou pioche:etat, pioche:base */
  async document({ doc, quoi, v }) { if (SANS18 && (doc === "dev" || doc === "captures")) return {}; recevoir(doc, quoi, v); await Coffre.garder(`d:${doc}:${quoi}`, { v, le: Date.now() }); dire(); return versionsDe(doc); },
  paquet: p => paquet(p).then(() => true), versions: () => versions,
  demande: ({ nom, args = [] }) => { if (!["liste", "cartes", "fiche", "chercher", "accueil", "miens", "vitrine", "suivis", "compteurs", "reglages", "etatDonnees", "enDev", "devListe", "captures", "goutsEcran", "gout", "test", "testTirer", "lien", "saga", "voisins", "panneau", "nombres"].includes(nom)) throw new Error("demande inconnue"); return E[nom](...args); },
  /** liste + premières cartes, en un seul aller-retour */
  page: ({ q, n = 24 }) => { const l = E.liste(q); return l.pret ? { ...l, notes: undefined, cartes: E.cartes(l.no, 0, n) } : l; },
  /** fiche complète d'un livre : dans quel document la chercher, s'il en faut un */
  besoin: ({ media, id }) => { if (media !== "livres" && media !== "bd") return null; const s = media === "bd" ? "bd" : "livre", n = ((versions[s + "_catalogue"] || {}).nb || {}).fiches; if (!n) return null; const nom = `${s}_fiches${crc32(id) % n}`; return lots[nom] ? null : nom; },
  completer: ({ media, id }) => { const s = media === "bd" ? "bd" : "livre", n = ((versions[s + "_catalogue"] || {}).nb || {}).fiches, f = n && (lots[`${s}_fiches${crc32(id) % n}`] || {})[id], c = f && paquets[s + "_catalogue"], i = c ? c.findIndex(k => k.id === id) : -1; if (i < 0) return false; if (c[i].complet) return false; c[i] = { ...c[i], ...f, b: c[i].b, complet: 1 }; assembler("livre"); return true; },
  etat: () => ({ ...etat, moteur: E.etatDonnees(), refus: REFUS.length }),
  /** le dernier écran calculé, montré tout de suite à l'ouverture en attendant le vrai calcul. Lié à la version : une règle changée ne peut pas laisser revenir un ancien écran */
  ecran: async ({ cle, version }) => { const e = await Coffre.lire("s:" + cle); return e && e.version === version ? e.v : null; },
  garderEcran: ({ cle, version, v }) => Coffre.garder("s:" + cle, { version, v }),
  /** vignettes de ses captures, gardées dans notre copie */
  vignette: ({ id }) => SANS18 ? null : Coffre.lire("m:" + id), garderVignette: ({ id, o }) => Coffre.garder("m:" + id, o),
  async oublier() { tour++; E.oublier(); for (const o of [paquets, versions, tas, lots]) for (const k of Object.keys(o)) delete o[k]; await Coffre.vider(); etat.copie = null; dire(); return true; },
};
function recevoir(doc, quoi, v) { if (doc === "pioche") { if (quoi === "etat") E.etat(v || {}); else if (Array.isArray(v && v.notes)) E.base(v.notes); } else E.nuage(doc, quoi, v); }
const versionsDe = doc => Object.fromEntries((PARTIES[doc] || []).filter(n => lisible(n + "_")).flatMap(n => [n + "_catalogue", ...(avecThemes(doc) ? [n + "_themes"] : [])]).map(n => [n, (versions[n] || {}).maj || 0]));
onmessage = async ({ data: { no, nom, args } }) => { try { postMessage({ no, ok: await cmd[nom](args || {}) }); } catch (e) { postMessage({ no, non: e && e.message || "erreur" }); } };
postMessage({ evt: "pret" });
