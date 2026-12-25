/* Dig — livres et BD : Découvrir / Suivi / Mes livres / Goûts. Même principe que mangas.js. Données privées (Firestore), écrites par scripts/fetch_livres.py :
   dig/livre (date, alias), livre_catalogue, _themes, _index*, _noms*, _fiches* et pareil pour bd_* ; dig/livre_etat = actions (livres et BD ensemble).
   Fiche courte k : {id « s:… » série Hardcover, « l:… » livre seul, « w:Q… » BD franco-belge (Wikidata),t titre,to titre français,a année,d début,de dernier tome sorti,dc nombre de tomes,
   et cours|fini,av [numéro, titre, date] prochain tome,n note sur 10,v votes,c score,w popularité,b parmi les meilleurs,ty roman|essai|fb|comics|rg,g genres,img,r résumé,u lien,wp article Wikipédia,
   x = 1 : BD,tm [[numéro, titre, date, note, votes]] (ses titres, ou fiche ouverte),th thèmes}.
   Le navigateur n'interroge jamais Hardcover (leurs conditions) : la fiche complète de chaque titre de la recherche est dans _fiches*.
   `ch` = dernier tome lu. Statuts : envie, encours, pause, arret, fini, non. */
const Livres = (() => {
  const CACHE = "pioche.livre1", PAS = 24;
  const O = (typeof Series !== "undefined" ? Series : require("./series.js")).outils, { Coffre, lireIndex, attenteIndex, Gouts, LOUPE, dec, ent, dateFr, jour, plat } = O;
  const GENRES = ["Aventure", "Biographie", "Classique", "Essais", "Fantasy", "Historique", "Horreur", "Humour", "Jeunesse", "Jeunes adultes", "Littérature", "Policier", "Romance", "Science-fiction", "Super-héros", "Thriller", "Western"];
  const TYPES = { "": { "": "Tous", roman: "Romans", essai: "Essais et documents" }, bd: { "": "Tous", fb: "Franco-belge", comics: "Comics", rg: "Romans graphiques" } }, TYPE1 = { roman: "Roman", essai: "Essai", fb: "BD franco-belge", comics: "Comics", rg: "Roman graphique" };
  const LIB = { envie: "À lire", encours: "En cours", pause: "En pause", arret: "Arrêté", fini: "Lu", non: "Pas pour moi" }, LUS = ["encours", "pause", "arret", "fini"];
  const PERIODES = [[92, "3 mois"], [365, "1 an"], [1095, "3 ans"], [0, "Tous"]];
  const VIDE = () => ({ robot: null, etat: {}, cat: [], catMaj: 0, nb: {}, index: {}, noms: {}, indexMaj: {}, directs: {}, pret: false });
  const D = { ...VIDE(), monde: "", tous: [], m: null, xs: [], parId: new Map(), ecran: "decouvrir", vue: "populaires", mes: "avoir", limite: PAS, filtres: { genres: [], sortie: "", etat: "" }, lus: false, ouvert: false };

  // ---------- modèle ----------
  const estBD = x => !!(x.x || (x.k || {}).x), bd = () => D.monde === "bd", sorte = () => (bd() ? "bd" : "livre");
  function fusion(etat, cat, alias = {}) {
    const net = e => Object.fromEntries(Object.entries(e || {}).filter(([, v]) => v !== undefined)), out = new Map(), par = new Map();
    for (const [id, e] of Object.entries(etat)) { const i = alias[id] || id; if (!par.has(i) || (par.get(i).maj || 0) < (e.maj || 0)) par.set(i, e); }   // un livre seul devenu série garde ce qu'il a noté
    for (const k of cat) if (!out.has(k.id)) out.set(k.id, { id: k.id, titre: k.t, s: null, ...net(par.get(k.id)), k });
    for (const [id, e] of par) if (!out.has(id) && e.titre && e.s) out.set(id, { id, k: e.fiche || null, ...e });
    return [...out.values()].map(x => suivante({ ...x, titre: (x.k && x.k.t) || x.titre, lu: LUS.includes(x.s) }));
  }
  // Série commencée : le score porte sur les tomes sortis qu'il n'a pas lus, chacun moitié moins que le précédent (même règle que les saisons). ct = série entière, sert à apprendre ses goûts
  function suivante(x) {
    const k = x.k; if (!k || !x.ch || !k.tm || !k.c) return x;
    const r = k.tm.filter(t => t[0] > x.ch && t[4] && (!t[2] || t[2] <= jour())); if (!r.length) return x;
    const p = r.reduce((s, t, i) => s + 0.5 ** i, 0), n = r.reduce((s, t, i) => s + t[3] * 0.5 ** i, 0) / p, v = r[0][4], P = k.x ? 30 : 150;
    return { ...x, k: { ...k, nr: n, c: (v * n + P * 7.6) / (v + P), ct: k.c } };
  }
  const dernier = x => (x.k || {}).dc || 0, serie = x => dernier(x) > 0;
  const retard = x => (x.ch == null || !dernier(x) ? 0 : Math.max(0, dernier(x) - x.ch));
  const aRattraper = x => x.s === "encours" && x.ch > 0 && retard(x) > 0;
  function passe(k, f) {
    if (f.genres.length && !f.genres.some(g => (k.g || []).includes(g))) return false;
    if (f.etat && f.etat !== (!k.dc ? "seul" : k.et === "fini" ? "fini" : "cours")) return false;
    return !f.sortie || (f.sortie === "an" ? (k.d || "") >= new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10) && k.d <= jour() : f.sortie === "2010" ? k.a >= 2010 : f.sortie === "1980" ? k.a >= 1980 && k.a < 2010 : k.a < 1980);
  }
  const pour = x => (x.pv ? x.pv.prevu : (x.k && x.k.c) || 0), chiffre = x => dec(pour(x), x.pv ? 1 : 2);
  // « Populaires » : strict, un tome sorti depuis moins de `jours` jours (0 = tous). « Meilleurs » : ses titres à lire et ses séries commencées y sont toujours
  function selection(xs, vue, jours = 0) {
    const min = jours ? new Date(Date.now() - jours * 864e5).toISOString().slice(0, 10) : "", ok = vue === "populaires" ? x => x.k.w > 0 && (x.k.de || !(x.k.d > jour())) && (!min || (x.k.de || "") >= min) : x => x.k.b || x.s === "envie" || aRattraper(x);
    return xs.filter(x => x.k && x.s !== "non" && ok(x)).sort(vue === "populaires" ? (a, b) => b.k.w - a.k.w : (a, b) => pour(b) - pour(a));
  }

  // ---------- affichage ----------
  const reg = () => (typeof S !== "undefined" && S.etat ? S.etat.reglages : {});
  const regler = (c, v) => { S.etat.reglages[c] = v; S.etat.reglages.maj = Date.now(); sauver(); rendre(); };
  const cle = c => c + (bd() ? "B" : "L"), type = () => reg()[cle("type")] || "", triPop = () => reg()[cle("triPop")] || "vues", periode = () => reg()[cle("periode")] ?? 365;
  const masques = () => reg()[cle("genresMasques")] || [], masque = (k, l = masques()) => (k.g || []).some(g => l.includes(g));
  const cachee = x => masque(x.k) && (D.vue === "populaires" || !(x.s === "envie" || aRattraper(x)));
  const img = k => (/^https:/.test(k.img) ? k.img : "https://assets.hardcover.app/" + k.img);
  const affiche = x => `<div class="affiche">${x.k && x.k.img ? `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(img(x.k))}" alt="" onerror="this.remove()">` : ""}<span>${esc(x.titre)}</span></div>`;
  const nomTomes = k => (k.dc ? `${ent(k.dc)} tome${k.dc > 1 ? "s" : ""}${k.et === "fini" ? ", série terminée" : ""}` : "");
  const auteurs = k => [...new Set((k.th || []).filter(t => t[0] === "@").map(t => t.slice(1)))].slice(0, 3).join(", ");
  const infos = k => [TYPE1[k.ty], k.a, nomTomes(k)].filter(Boolean).join(" · "), genres = k => (k.g || []).slice(0, 4).join(", ");
  const source = k => (k.n ? `<div class="sub">Hardcover ${dec(k.n / 2, 2)}/5 · ${ent(k.v || 0)} note${k.v > 1 ? "s" : ""}</div>` : "");
  const bt = (act, txt, plein, extra = "") => `<button class="btn small${plein ? "" : " ghost"}" data-lact="${act}" ${extra}>${txt}</button>`;
  const blocScore = x => pour(x) ? `<div class="scoreS" title="${x.pv ? "Note prévue pour toi" : "Score public"}">${chiffre(x)}<small>${x.pv ? "/ 10 prévu" : "score"}</small></div>` : "";
  const btNote = x => bt("noter", x.n != null ? `★ ${fmt(x.n)}/10` : "☆ Noter");
  const tome = x => serie(x) ? `<label class="chap">Tomes lus <input type="number" inputmode="numeric" min="0" step="1" data-lchg="ch" value="${x.ch ?? ""}" aria-label="Dernier tome lu de ${esc(x.titre)}"> / ${ent(dernier(x))}</label>${retard(x) ? bt("suivant", `Tome ${(x.ch || 0) + 1} lu`, true) : ""}` : bt("fini", "J'ai fini", true);
  const venir = k => (k.av && k.av[2] > jour() ? `tome ${k.av[0]} prévu le ${dateFr(k.av[2])}` : k.d > jour() ? `sortie prévue le ${dateFr(k.d)}` : "");
  const retardTxt = x => { const r = retard(x), k = x.k || {}; return [r ? `<b class="noto">${ent(r)} tome${r > 1 ? "s" : ""} à lire</b>` : serie(x) && x.ch != null ? "à jour" : "", serie(x) && k.et === "fini" ? "série terminée" : "", venir(k)].filter(Boolean).join(" · "); };
  function boutons(x) {
    if (x.s === "encours") return tome(x);
    if (x.lu) return btNote(x) + (x.s === "fini" ? "" : bt("commence", "Reprendre"));
    if (x.s === "non") return bt("retablir", "Rétablir");
    return bt("envie", x.s === "envie" ? "✓ À lire" : "+ À lire", x.s === "envie") + bt("commence", "Je lis") + bt("fini", "Déjà lu");
  }
  const carte = (x, rang) => { const k = x.k || {}, a = auteurs(k); return `<li class="card cs" data-lid="${esc(x.id)}">
      <button class="ouvrir" data-lact="fiche" aria-label="Fiche de ${esc(x.titre)}">${affiche(x)}</button>
      <div class="body"><div class="tete"><button class="titreS" data-lact="fiche">${rang ? `<span class="muted">${rang}.</span> ` : ""}${esc(x.titre)}${aRattraper(x) ? ' <span class="badge st">suite à lire</span>' : x.lu && x.s !== "fini" ? ` <span class="badge gray">${LIB[x.s].toLowerCase()}</span>` : ""}</button>${blocScore(x)}</div>
        ${k.to ? `<div class="sub">${esc(k.to)}</div>` : ""}${a ? `<div class="sub">${esc(a)}</div>` : ""}<div class="sub">${esc(x.k ? infos(k) : "Fiche introuvable")}</div>${genres(k) ? `<div class="sub">${esc(genres(k))}</div>` : ""}${source(k)}${k.de && D.ecran === "decouvrir" && D.vue === "populaires" ? `<div class="sub">${k.dc ? "Dernier tome sorti" : "Sorti"} le ${dateFr(k.de)}</div>` : ""}${venir(k) ? `<div class="sub">${venir(k)}</div>` : ""}${x.s === "encours" && x.n != null ? `<div class="sub">Ta note : ★ ${fmt(x.n)}/10</div>` : ""}
        <div class="actsS">${boutons(x)}<button class="btn small ghost plusS" data-lact="fiche" aria-label="Plus">⋯</button></div></div></li>`; };
  const cartes = (l, rang) => `<ol class="list grilleS">${l.slice(0, D.limite).map((x, i) => carte(x, rang ? i + 1 : 0)).join("")}</ol>` + (l.length > D.limite ? `<button class="btn ghost more" data-lact="plus">Afficher plus</button>` : "");
  const seg = (nom, choix, actif) => `<div class="seg" role="group">${choix.map(([v, t]) => `<button data-lact="${nom}" data-v="${v}" class="${v === actif ? "on" : ""}" aria-pressed="${v === actif}">${t}</button>`).join("")}</div>`;
  const puce = (act, v, t, on) => `<button class="chip${on ? " on" : ""}" data-lact="${act}" data-v="${esc(v)}">${esc(t)}</button>`;
  const vide = (t, b = "") => `<p class="empty">${t} ${b}</p>`;

  function panneau() {
    const f = D.filtres, nb = f.genres.length + !!f.sortie + !!f.etat, m = masques();
    return `<button class="btn small ghost ouvreF" data-lact="panneau">Filtres${nb ? ` · ${nb}` : ""}</button><div class="panneau${D.ouvert ? " on" : ""}">
      <h4>Genre</h4><div class="chips">${GENRES.filter(g => !m.includes(g)).map(g => puce("genre", g, g, f.genres.includes(g))).join("")}</div>
      <h4>Format</h4><div class="chips">${[["", "Tous"], ["seul", "Un seul tome"], ["fini", "Série terminée"], ["cours", "Série en cours"]].map(([v, t]) => puce("etat", v, t, f.etat === v)).join("")}</div>
      <h4>Première parution</h4><div class="chips">${[["", "Toutes"], ["an", "Moins d'un an"], ["2010", "Depuis 2010"], ["1980", "1980-2009"], ["avant", "Avant 1980"]].map(([v, t]) => puce("sortie", v, t, f.sortie === v)).join("")}</div>
      ${nb ? `<button class="lien" data-lact="effacer">Effacer les filtres</button>` : ""}
      <h4>Genres masqués <span class="hint">gardés en mémoire</span></h4><div class="chips">${m.map(g => puce("demasquer", g, g + " ✕", true)).join("")}
        <select id="masquerL" aria-label="Masquer un genre"><option value="">+ Masquer…</option>${GENRES.filter(g => !m.includes(g)).map(g => `<option>${esc(g)}</option>`).join("")}</select></div></div>`;
  }
  function decouvrir() {
    const pop = D.vue === "populaires", tout = selection(D.xs, D.vue, pop ? periode() : 0).filter(x => !cachee(x) && passe(x.k, D.filtres) && (!type() || x.k.ty === type()));
    if (pop && triPop() === "score") tout.sort((a, b) => pour(b) - pour(a));
    const deja = tout.filter(x => x.lu && !aRattraper(x)), l = D.lus ? tout : tout.filter(x => !deja.includes(x));
    const hc = `<a href="https://hardcover.app" target="_blank" rel="noopener">Hardcover</a>`;
    const aide = pop ? `Les plus lus du moment d'après ${hc}${bd() ? ", et les plus consultées sur Wikipédia en français pour la BD franco-belge" : ""}, parmi ceux qui ont une sortie récente.` : `Les mieux notés de ${hc}${D.gouts && D.xs.some(x => x.pv) ? ", classés par note prévue d'après tes notes" : ", note tirée vers la moyenne quand il y a peu de votes"}.${bd() ? " Beaucoup de BD franco-belges ont trop peu de notes pour y figurer." : ""}`;
    return `<div class="decouvrir"><aside>${panneau()}</aside><div>${seg("vueD", [["populaires", "Populaires"], ["meilleurs", "Meilleurs"]], D.vue)}
      <div class="chips periode"><span class="sub">Type :</span>${Object.entries(TYPES[D.monde]).map(([v, t]) => puce("type", v, t, type() === v)).join("")}</div>
      ${pop ? `<div class="chips periode"><span class="sub">Dernière sortie depuis :</span>${PERIODES.map(([v, t]) => puce("periode", String(v), t, periode() === v)).join("")}</div><div class="chips periode"><span class="sub">Trier par :</span>${[["vues", "Popularité"], ["score", "Score"]].map(([v, t]) => puce("triPop", v, t, triPop() === v)).join("")}</div>` : ""}
      <p class="meta">${aide}<br>${l.length} titres${deja.length ? ` · ${deja.length} déjà lus ou en cours ${D.lus ? "affichés" : "masqués"} · <button class="lien" data-lact="dejaLus">les ${D.lus ? "masquer" : "afficher"}</button>` : ""}</p>
      ${l.length ? cartes(l, true) : vide(pop && periode() ? "Aucun titre avec ces filtres sur cette période." : "Aucun titre avec ces filtres.", `<button class="lien" data-lact="effacer">Effacer les filtres</button>`)}</div></div>`;
  }
  const ligne = x => `<li class="ligneS" data-lid="${esc(x.id)}"><button class="ouvrir" data-lact="fiche" aria-label="Fiche de ${esc(x.titre)}">${affiche(x)}</button><div><button class="titreS" data-lact="fiche">${esc(x.titre)}</button><div class="sub">${retardTxt(x)}</div><div class="actsS">${x.s === "encours" ? tome(x) : x.s === "pause" ? bt("commence", "Reprendre") : ""}</div></div><span class="meta">${x.n != null ? `★ ${fmt(x.n)}` : ""}</span></li>`;
  function suivi() {
    const cours = D.xs.filter(x => x.s === "encours").sort((a, b) => (b.n || 0) - (a.n || 0) || (b.maj || 0) - (a.maj || 0)), av = D.xs.filter(x => (x.lu && x.s !== "arret" || x.s === "envie") && venir(x.k || {})).sort((a, b) => (a.k.av ? a.k.av[2] : a.k.d).localeCompare(b.k.av ? b.k.av[2] : b.k.d));
    const sec = (titre, hint, l) => l.length ? `<h2>${titre} <span class="hint">${hint}</span></h2><ul class="plain">${l.map(ligne).join("")}</ul>` : "";
    return (sec("Suite à lire", "le tome suivant est sorti", cours.filter(aRattraper)) + sec("En cours", "", cours.filter(x => !aRattraper(x))) + sec("Bientôt", "sortie annoncée", av.filter(x => x.s !== "encours")) + sec("En pause", "", D.xs.filter(x => x.s === "pause"))) || vide("Aucune lecture en cours. Touche « Je lis » sur un titre pour le suivre.");
  }
  function mes() {
    const tri = (a, b) => (b.n ?? -1) - (a.n ?? -1) || pour(b) - pour(a), l = { avoir: D.xs.filter(x => x.s === "envie" || aRattraper(x)).sort((a, b) => (b.s === "envie") - (a.s === "envie") || pour(b) - pour(a)),
      cours: D.xs.filter(x => x.s === "encours" || x.s === "pause").sort(tri), lus: D.xs.filter(x => x.s === "fini").sort(tri), ecartes: D.xs.filter(x => x.s === "non" || x.s === "arret") };
    return seg("vueM", [["avoir", `À lire ${l.avoir.length}`], ["cours", `En cours ${l.cours.length}`], ["lus", `Lus ${l.lus.length}`], ["ecartes", `Arrêtés ${l.ecartes.length}`]], D.mes) +
      (l[D.mes].length ? cartes(l[D.mes]) : vide({ avoir: "Ta liste est vide.", cours: "Aucune lecture en cours.", lus: "Aucun titre lu. Cherche ceux que tu as déjà lus pour les noter.", ecartes: "Aucun titre arrêté." }[D.mes], `<button class="lien" data-lact="chercher">Rechercher un titre</button>`));
  }
  function rendre() {
    const el = $("#livresCorps"), accueil = $("#accueilLivres"), nbEl = $("#nbLivres");
    if (document.activeElement && document.activeElement.dataset.lchg && el.contains(document.activeElement)) document.activeElement.blur();
    if (!D.pret || !D.robot || !D.cat.length) {
      const co = D.m && D.m.NU.user; accueil.innerHTML = nbEl.innerHTML = "";
      el.innerHTML = vide(!co && !D.pret ? `Tes livres sont privés : <button class="lien" data-lact="connexion">connecte-toi</button> pour les voir.` : D.pret ? "Le robot prépare le catalogue de livres. Reviens dans une vingtaine de minutes." : "Chargement de tes livres…"); return;
    }
    const ids = new Set(D.cat.map(k => k.id)); D.tous = fusion(D.etat, [...D.cat, ...Object.values(D.directs).filter(k => !ids.has(k.id) && D.etat[k.id])], D.robot.alias); D.parId = new Map(D.tous.map(x => [x.id, x]));
    const l1 = D.tous.filter(x => !estBD(x)), l2 = D.tous.filter(estBD), g1 = Gouts.predire("livre", l1), g2 = Gouts.predire("bd", l2);
    D.xs = bd() ? l2 : l1; D.gouts = bd() ? g2 : g1;
    const past = (n => n ? ` <span class="pastille">${n}</span>` : ""), nb = D.tous.filter(aRattraper).length, rail = selection(l1, "populaires", reg().periodeL ?? 365).filter(x => !x.s && !masque(x.k, reg().genresMasquesL || []) && (!reg().typeL || x.k.ty === reg().typeL)).slice(0, 14);
    nbEl.innerHTML = past(nb); D.tous.filter(x => x.s && x.k && x.k.dc && !x.k.tm).slice(0, 5).forEach(completer);
    accueil.innerHTML = rail.length ? `<h2 class="gap">Livres du moment <button class="lien" data-lact="allerD">Tout voir</button></h2><div class="rail">${rail.map(x => `<button class="vign" data-lact="fiche" data-lid="${esc(x.id)}">${affiche(x)}<span class="sub"><b class="noto">${pour(x) ? chiffre(x) : ""}</b> · ${x.k.a || ""}</span></button>`).join("")}</div>` : "";
    el.innerHTML = `<div class="chips" role="group" aria-label="Livres ou BD">${puce("monde", "", "Livres", !bd())}${puce("monde", "bd", "BD", bd())}</div><nav class="sousnav">${[["decouvrir", "Découvrir"], ["suivi", "Suivi" + past(D.xs.filter(aRattraper).length)], ["mes", bd() ? "Mes BD" : "Mes livres"], ["gouts", "Goûts"]].map(([v, t]) => `<button data-lact="ecran" data-v="${v}" class="${v === D.ecran ? "on" : ""}">${t}</button>`).join("")}</nav><button class="champ" data-lact="chercher">${LOUPE} Rechercher ${bd() ? "une BD" : "un livre"}…</button>` +
      { decouvrir, suivi, mes, gouts: () => MesGouts.html(sorte()) }[D.ecran]() +
      `<p class="meta pied">Notes, lecteurs, tomes, images et résumés : <a href="https://hardcover.app" target="_blank" rel="noopener">Hardcover</a>. BD franco-belges : <a href="https://www.wikidata.org" target="_blank" rel="noopener">Wikidata</a> et Wikipédia. Mis à jour le ${new Date(D.robot.maj).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}.</p>`;
  }

  // ---------- fiche ----------
  const enFr = t => (t.match(/\b(les?|la|des|une?|du|dans|est|et|pour|qui)\b/gi) || []).length >= 4;
  const listeTomes = x => { const l = (x.k || {}).tm || []; return l.length ? `<details class="bloc"${x.s === "encours" ? " open" : ""}><summary>${l.length} tome${l.length > 1 ? "s" : ""}</summary><ul class="plain tomes">${l.map(t => `<li><span>${x.ch >= t[0] ? "✓ " : ""}<b>${t[0]}.</b> ${esc(t[1])} <span class="muted">${t[2] > jour() ? `prévu le ${dateFr(t[2])}` : t[2].slice(0, 4)}</span></span><span class="meta">${t[4] ? dec(t[3] / 2, 1) + "/5" : ""}</span></li>`).join("")}</ul></details>` : ""; };
  function fiche(id) {
    const x = D.parId.get(id); if (!x) return;
    const k = x.k || {}, dlg = $("#ficheDlg"), a = auteurs(k);
    const acts = [!x.s || x.s === "non" ? bt("envie", "+ À lire") : "", x.s === "envie" ? bt("retablir", "Retirer de ma liste") : "", x.s !== "encours" ? bt("commence", x.lu ? "Je le reprends" : "Je le lis") : bt("pause", "En pause"), x.lu ? btNote(x) : "", x.s !== "fini" && (serie(x) || x.s !== "encours") ? bt("fini", x.lu ? "J'ai fini" : "Déjà lu") : "",
      x.s === "encours" || x.s === "pause" ? bt("arret", "J'arrête") : "", x.lu ? bt("retablir", "Pas lu") : x.s !== "non" ? bt("non", "Pas pour moi") : bt("retablir", "Rétablir")].join("");
    const liens = [/^https:\/\/hardcover\.app\//.test(k.u || "") ? `<a href="${esc(k.u)}" target="_blank" rel="noopener">Voir sur Hardcover</a>` : "", k.wp ? `<a href="https://fr.wikipedia.org/wiki/${encodeURIComponent(k.wp.replace(/ /g, "_"))}" target="_blank" rel="noopener">Wikipédia</a>` : ""].filter(Boolean).join(" · ");
    $("#ficheCorps").innerHTML = `<div class="ficheS" data-lid="${esc(id)}"><div class="haut">${affiche(x)}<div><div class="tete"><h3>${esc(x.titre)}</h3>${blocScore(x)}</div>
        ${k.to ? `<div class="sub">${esc(k.to)}</div>` : ""}<div class="sub">${esc([infos(k), genres(k)].filter(Boolean).join(" · "))}</div>${a ? `<div class="sub">De ${esc(a)}</div>` : ""}${source(k)}${x.s ? `<span class="badge st">${LIB[x.s]}</span>` : ""}</div></div>
      ${x.pv ? Gouts.expliquer(x, estBD(x) ? "bd" : "livre") : ""}${k.r ? `<p>${enFr(k.r) ? "" : '<span class="badge gray">EN</span> '}${esc(k.r)}</p>` : ""}
      ${x.lu && x.s !== "fini" ? `<p class="sub">${retardTxt(x)}</p><div class="actsS">${tome(x)}</div>` : venir(k) ? `<p class="sub">${venir(k)}</p>` : ""}${listeTomes(x)}<div class="actsS">${acts}</div><p class="sub">${liens}</p></div>`;
    if (!dlg.open) dlg.showModal();
    completer(x);
  }
  // Fiche complète (tomes, résumé, image) : dans dig/livre_fiches*, un document pour plusieurs milliers de titres, choisi par crc32 comme le robot
  const TABLE = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc32 = t => { let c = 0xFFFFFFFF; for (const o of new TextEncoder().encode(t)) c = TABLE[(c ^ o) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const lots = new Map(), demandes = new Set();
  async function completer(x) {
    const s = estBD(x) ? "bd" : "livre", n = (D.nb[s] || {}).fiches, k = x.k || {};
    if (!n || !D.m || demandes.has(x.id) || !(k.leger || (k.dc && !k.tm))) return;
    demandes.add(x.id); const nom = `${s}_fiches${crc32(x.id) % n}`;
    try {
      if (!lots.has(nom)) lots.set(nom, D.m.lirePaquet(nom));
      const f = ((await lots.get(nom)) || { donnees: {} }).donnees[x.id]; if (!f) return;
      const i = D.cat.findIndex(c => c.id === x.id); if (i >= 0) D.cat[i] = { ...D.cat[i], ...f, b: D.cat[i].b }; else D.directs[x.id] = f;
      const fin = () => { const a = document.activeElement; if (a && a.dataset.lchg) return setTimeout(fin, 1500); rendre(); if (!D.parId.has(x.id) || (D.parId.get(x.id).k || {}).leger) D.parId.set(x.id, { ...x, k: f }); const o = $("#ficheCorps [data-lid]"); if ($("#ficheDlg").open && o && o.dataset.lid === x.id) fiche(x.id); };   // jamais pendant qu'il saisit un tome
      cacher(); fin();
    } catch { demandes.delete(x.id); lots.delete(nom); }
  }

  // ---------- recherche ----------
  function chercher(q) {
    const res = $("#rechRes"); if (!plat(q)) return void (res.innerHTML = "");
    const s = sorte(), noms = D.noms[s] || {}, tri = l => l.map((o, i) => ({ ...o, i })).sort((a, b) => b.r - a.r || a.i - b.i);
    const miens = tri(D.xs.filter(x => x.s && x.s !== "non").map(x => ({ x, ...Mangas.trouver(q, [x.titre, x.k && x.k.to], noms[x.id]) })).filter(o => o.r)).slice(0, 8), pris = new Set(miens.map(o => o.x.id));
    const autres = tri((D.index[s] || []).filter(([id]) => !pris.has(id)).map(([id, i]) => ({ id, i0: i, ...Mangas.trouver(q, [i[0], i[4]], noms[id]) })).filter(o => o.r)).slice(0, 20).map(({ id, i0: i, t2 }) => {
      const x = D.parId.get(id) || { id, titre: i[0], s: null, k: { id, t: i[0], a: i[1], n: i[2], v: i[3], to: i[4], ty: i[5], c: i[2] ? (i[3] * i[2] + (bd() ? 228 : 1140)) / (i[3] + (bd() ? 30 : 150)) : null, leger: 1, ...(bd() ? { x: 1 } : {}) } }; D.parId.set(id, x); return { x, t2 }; });
    const li = ({ x, t2 }) => { const autre = t2 || (x.k && x.k.to); return `<li><button class="resu" data-lact="fiche" data-lid="${esc(x.id)}"><span>${esc(x.titre)}${autre ? ` <span class="muted">(${esc(autre)})</span>` : ""} <span class="meta">${x.k && x.k.a || ""}</span></span><span class="meta">${x.s ? LIB[x.s] : pour(x) ? chiffre(x) : ""}</span></button></li>`; };
    res.innerHTML = (miens.length ? `<h4>${bd() ? "Mes BD" : "Mes livres"}</h4><ul class="plain">${miens.map(li).join("")}</ul>` : "") + (autres.length ? `<h4>Tous les titres</h4><ul class="plain">${autres.map(li).join("")}</ul>` : D.index[s] ? (miens.length ? "" : vide(`Aucun titre trouvé parmi les ${bd() ? "BD" : "livres"}.`, `<button class="lien" data-lact="autreMonde">Chercher parmi les ${bd() ? "livres" : "BD"}</button>`)) : vide(attenteIndex(D, "data-lact")));
  }
  async function ouvrirRecherche() {
    if (!D.pret) return $("#cloudBtn").click();
    const dlg = $("#rechDlg"); dlg.dataset.m = "livres"; $("#rechTxt").placeholder = "Titre français, anglais ou titre d'un tome…"; $("#rechRes").innerHTML = ""; if (!dlg.open) dlg.showModal(); $("#rechTxt").focus();
    const s = sorte(), maj = D.catMaj, encore = () => { if (dlg.open && dlg.dataset.m === "livres" && s === sorte()) chercher($("#rechTxt").value); };
    D.rate = false; encore(); if (D.index[s] && D.indexMaj[s] === maj) return;   // un index d'hier reste utilisable pendant que le nouveau arrive
    const lire = n => Promise.all(Array.from({ length: D.nb[s][n] }, (_, i) => lireIndex(D, `${s}_${n}${i}`))).then(l => Object.assign({}, ...l.map(o => o.donnees)));
    try { const l = Object.entries(await lire("index")).sort((a, b) => b[1][6] - a[1][6]); D.index[s] = l; D.indexMaj[s] = maj; encore(); } catch { D.rate = !D.index[s]; return encore(); }
    lire("noms").then(n => { D.noms[s] = n; encore(); }).catch(() => {});
  }

  // ---------- actions ----------
  function maj(x, chgt, msg) {
    const avant = D.etat[x.id], e = { ...(avant || {}), ...(x.maj && !avant ? { s: x.s, n: x.n, ch: x.ch } : {}), ...chgt, titre: x.titre, maj: Date.now() };
    if (x.k) { const { r, w, th, tm, nr, ct, b, leger, ...f } = x.k; e.fiche = JSON.parse(JSON.stringify({ ...f, c: ct || f.c })); }   // garde la fiche si le titre quitte le catalogue
    for (const c of Object.keys(e)) if (e[c] === undefined) delete e[c];
    ecrire(x.id, e); toast(msg, () => ecrire(x.id, avant || null));
  }
  function ecrire(id, e) {
    if (e) D.etat[id] = e; else delete D.etat[id];
    rendre(); cacher();
    if (!D.m || !D.m.NU.user) return toast("Non enregistré : connexion en cours, réessaie dans un instant");
    D.m.ecrireEtats("livre", { [id]: e }).catch(err => toast("Non enregistré : " + (err.message || err)));
  }
  function noter(x, chgt = {}) {
    const autres = D.xs.filter(y => y.id !== x.id && y.lu && y.n != null).map(y => ({ id: y.id, title: y.titre, note: y.n })).sort((p, q) => q.note - p.note);
    demanderNote(x.id, false, { titre: x.titre, note: x.n, notes: autres, ok: n => maj(x, { ...chgt, n }, `${x.titre} : ${n}/10`) });
  }
  function commencer(x) {
    if (!serie(x)) return maj(x, { s: "encours" }, `${x.titre} : en cours`);
    Mangas.demanderNombre({ titre: x.titre, question: "Combien de tomes as-tu déjà lus ?", valeur: x.ch, max: dernier(x), ok: ch => lireTome({ ...x, s: x.s === "fini" ? "fini" : "" }, ch, "encours") });
  }
  function lireTome(x, ch, s = x.s) {
    if (!Number.isInteger(ch) || ch < 0) return rendre();
    const fin = x.s !== "fini" && ch > 0 && (x.k || {}).et === "fini" && dernier(x) && ch >= dernier(x);
    maj(x, { ch, s: fin ? "fini" : s }, `${x.titre} : ${fin ? "terminé" : ch ? `tome ${ch} lu` : "en cours"}`);
  }
  function masquer(l) { D.filtres.genres = D.filtres.genres.filter(g => !l.includes(g)); regler(cle("genresMasques"), l); }
  const vers = (c, v) => { D[c] = v; D.limite = PAS; rendre(); }, sansFiltre = () => ({ genres: [], sortie: "", etat: "" });
  const NAV = {
    monde: v => { D.monde = v; D.filtres = sansFiltre(); vers("limite", PAS); scrollTo(0, 0); }, autreMonde: () => { NAV.monde(bd() ? "" : "bd"); ouvrirRecherche(); },
    connexion: () => $("#cloudBtn").click(), plus: () => { D.limite += PAS; rendre(); }, ecran: v => { vers("ecran", v); scrollTo(0, 0); }, vueD: v => vers("vue", v), vueM: v => vers("mes", v),
    dejaLus: () => { D.lus = !D.lus; rendre(); }, panneau: () => { D.ouvert = !D.ouvert; rendre(); }, chercher: () => ouvrirRecherche(),
    genre: v => { const g = D.filtres.genres, i = g.indexOf(v); i < 0 ? g.push(v) : g.splice(i, 1); rendre(); }, sortie: v => { D.filtres.sortie = v; rendre(); }, etat: v => { D.filtres.etat = v; rendre(); },
    type: v => regler(cle("type"), v), periode: v => regler(cle("periode"), +v), demasquer: v => masquer(masques().filter(g => g !== v)), triPop: v => regler(cle("triPop"), v), effacer: () => { D.filtres = sansFiltre(); type() ? regler(cle("type"), "") : rendre(); },
    allerD: () => { D.monde = ""; D.vue = "populaires"; vers("ecran", "decouvrir"); choisirMedia("livres"); },
  };
  function action(b) {
    const act = b.dataset.lact, v = b.dataset.v;
    if (NAV[act]) return NAV[act](v);
    const porteur = b.closest("[data-lid]"), x = porteur && D.parId.get(porteur.dataset.lid); if (!x) return;
    if (act === "fiche") return fiche(x.id);
    for (const d of ["#ficheDlg", "#rechDlg"]) if ($(d).open) $(d).close();
    if (act === "envie") { const off = x.s === "envie"; return maj(x, { s: off ? null : "envie" }, `${x.titre} : ${off ? "retiré" : "à lire"}`); }
    if (act === "suivant") return lireTome(x, (x.ch || 0) + 1);
    if (act === "commence") return commencer(x);
    if (act === "pause") return maj(x, { s: "pause" }, `${x.titre} : en pause`);
    if (act === "arret") return maj(x, { s: "arret" }, `${x.titre} : arrêté`);
    if (act === "non") return maj(x, { s: "non" }, `${x.titre} : pas pour moi`);
    if (act === "retablir") return maj(x, { s: null }, `${x.titre} : retiré de la liste`);
    if (act === "fini") return noter(x, { s: "fini", ...(dernier(x) ? { ch: dernier(x) } : {}) });
    if (act === "noter") return noter(x);
  }

  // ---------- données ----------
  function cacher() { return Coffre.ecrire(CACHE, { robot: D.robot, etat: D.etat, cat: D.cat, catMaj: D.catMaj, nb: D.nb, directs: D.directs }); }
  async function catalogue() {
    if (!D.robot || D.catMaj === D.robot.maj) return;
    const lire = async nom => {
      const [p, t] = await Promise.all([D.m.lirePaquet(nom + "_catalogue"), D.m.lirePaquet(nom + "_themes").catch(() => null)]);
      if (p && t) for (const k of p.donnees) k.th = (t.donnees.th[k.id] || []).map(i => t.donnees.noms[i]);
      return p;
    };
    try { const [p, a] = await Promise.all([lire("livre"), lire("bd")]); if (p) { Object.assign(D, { cat: [...p.donnees, ...(a ? a.donnees : [])], nb: { livre: p.nb, bd: (a || {}).nb }, catMaj: p.maj }); lots.clear(); demandes.clear(); cacher(); rendre(); } } catch (e) { toast("Catalogue de livres indisponible : " + (e.message || e)); }
  }
  function ouvrir(m) {   // appelé quand l'utilisateur est connecté
    if (D.suivi) return;
    D.m = m; const recu = new Set();
    D.suivi = m.suivreMedia("livre", (quoi, v) => {
      if (quoi === "erreur") return toast("Livres : " + v);
      if (quoi === "robot") { D.robot = v; catalogue(); }
      if (quoi === "etat") D.etat = (v && v.series) || {};
      recu.add(quoi);
      if (recu.size === 3) { D.pret = true; cacher(); }
      rendre();
    });
  }
  function fermer() { if (D.suivi) D.suivi(); Gouts.oublier("livre"); Gouts.oublier("bd"); Object.assign(D, VIDE(), { suivi: null }); Coffre.effacer(CACHE); rendre(); }
  function init() {
    Coffre.lire(CACHE).then(c => { if (c && !D.suivi) { Object.assign(D, c, { pret: true }); rendre(); } });
    document.addEventListener("click", e => { const b = e.target.closest("[data-lact]"); if (b) action(b); });
    document.addEventListener("change", e => {
      if (e.target.id === "masquerL" && e.target.value) return masquer([...masques(), e.target.value]);
      if (e.target.dataset.lchg !== "ch") return;
      const id = e.target.closest("[data-lid]").dataset.lid, x = D.parId.get(id), v = e.target.value.trim(); if (!x) return;
      lireTome(x, v === "" ? NaN : +v); if ($("#ficheDlg").open) fiche(id);
    });
    $("#rechTxt").addEventListener("input", e => { if ($("#rechDlg").dataset.m === "livres") chercher(e.target.value); });
    rendre();
  }
  return { init, ouvrir, fermer, rendre, ouvrirRecherche, fusion, suivante, retard, aRattraper, selection, passe, masque, estBD, crc32, pour, D };
})();
if (typeof module !== "undefined") module.exports = Livres;
