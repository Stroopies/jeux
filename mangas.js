/* Dig — mangas et webtoons : Découvrir / Suivi / Mes mangas. Même principe que films.js. Données privées (Firestore) :
   dig/manga_liste = import du sheet ; dig/manga, manga_catalogue, manga_themes, manga_index = robot (MangaBaka, MyAnimeList) ; dig/manga_etat = actions.
   Fiche courte k : {id « m:… » MyAnimeList ou, sinon, « u:… » MangaUpdates, « b:… » MangaBaka,t titre,to titre original,a année,d début,ty manga|manhwa|manhua|autre,g genres,n note,v votes,c score,
   dc dernier chapitre sorti,et cours|fini|pause,w popularité (MangaBaka),ap note Anime-Planet sur 5,src « b » = note de MangaBaka,de date du dernier chapitre (populaires),img,r résumé,u lien MangaBaka,th thèmes}.
   Titres 18+ (k.x = 1, documents manga18_*) : bascule « Normal / 18+ », tout est séparé (listes, recherche, notes prévues) ; l'accueil et les pastilles les ignorent.
   `ch` d'un titre = dernier chapitre lu. Statuts : envie, encours, pause, arret, fini, non. Les notes comptent aussi pour une lecture en cours. */
const Mangas = (() => {
  const CACHE = "pioche.manga3", PAS = 24, RETARD = 20;   // « Lire 20+ » dans son sheet : à rattraper à partir de 20 chapitres
  const O = (typeof Series !== "undefined" ? Series : require("./series.js")).outils, { Coffre, lireIndex, attenteIndex, Gouts, LOUPE, dec, ent, dateFr, jour, plat } = O;
  const GENRES = { Action: "Action", Adventure: "Aventure", Comedy: "Comédie", Drama: "Drame", Fantasy: "Fantastique", Horror: "Horreur", Isekai: "Isekai", Mystery: "Mystère", Romance: "Romance", School: "École", "Sci-Fi": "Science-fiction", "Slice of Life": "Tranche de vie", Sports: "Sport", Supernatural: "Surnaturel", Suspense: "Suspense", "Boys Love": "Boys love", "Girls Love": "Girls love" };
  const AUTRES = { Ecchi: "Ecchi", Harem: "Harem", Shoujo: "Shoujo", Josei: "Josei", Shounen: "Shounen", Seinen: "Seinen", Historical: "Historique", "Martial Arts": "Arts martiaux", Psychological: "Psychologique", Mecha: "Mecha", Gore: "Gore", Military: "Militaire", Music: "Musique", "Award Winning": "Primé", Reincarnation: "Réincarnation", "Adult Cast": "Personnages adultes", Parody: "Parodie", Vampire: "Vampires", Tragedy: "Tragédie", "Gender Bender": "Changement de sexe", Smut: "Érotique", Mature: "Public averti", Mythology: "Mythologie", Survival: "Survie", Villainess: "Méchante", "Super Power": "Super-pouvoirs", "Time Travel": "Voyage dans le temps", Workplace: "Travail", Gourmet: "Cuisine" };
  const nomG = g => GENRES[g] || AUTRES[g] || g;
  const TYPES = { "": "Tous", manga: "Mangas", manhwa: "Webtoons coréens", manhua: "Chinois", autre: "Autres" }, TYPE1 = { manga: "Manga", manhwa: "Webtoon coréen", manhua: "Manhua chinois", autre: "Webtoon" };
  const LIB = { envie: "À lire", encours: "En cours", pause: "En pause", arret: "Arrêté", fini: "Lu", non: "Pas pour moi" }, LUS = ["encours", "pause", "arret", "fini"];
  const PERIODES = [[7, "1 semaine"], [31, "1 mois"], [92, "3 mois"], [365, "1 an"], [0, "Tous"]];
  const D = { liste: [], robot: null, etat: {}, cat: [], catMaj: 0, index: null, index18: null, noms: null, noms18: null, indexMaj: {}, monde: "", tous: [], m: null, pret: false, xs: [], parId: new Map(), directs: {}, tags: {},
    ecran: "decouvrir", vue: "populaires", mes: "avoir", limite: PAS, filtres: { genres: [], sortie: "", etat: "" }, lus: false, ouvert: false };

  // ---------- modèle ----------
  const adulte = x => !!(x.x || (x.k || {}).x), x18 = () => D.monde === "x";
  const score = (n, v) => (v * n + 35000) / (v + 5000);
  function fusion(liste, robot, etat, cat) {
    const parCle = new Map(((robot || {}).fiches || []).map(f => [f.cle, f])), fiches = new Map((cat || []).map(k => [k.id, k])), out = new Map();
    const net = e => Object.fromEntries(Object.entries(e || {}).filter(([, v]) => v !== undefined));
    for (const t of liste) {
      const f = parCle.get(t.cle) || {}, lie = f.id && f.confiance !== "doute" && fiches.has(f.id), id = lie ? f.id : "c:" + t.cle, k = lie ? fiches.get(id) : null;
      if (out.has(id) || f.confiance === "exclu") continue;
      out.set(id, { id, cle: t.cle, titre: k ? k.t : t.t, k, s: t.s, n: t.n, ch: t.ch, x: t.x, hl: t.hl, doute: lie ? null : [f.id, ...(f.autres || [])].map(i => fiches.get(i)).filter(Boolean), ...net(etat[id]) });
    }
    for (const k of fiches.values()) if (!out.has(k.id)) out.set(k.id, { id: k.id, titre: k.t, k, s: null, ...net(etat[k.id]) });
    for (const [id, e] of Object.entries(etat)) if (!out.has(id) && e.titre && e.s) out.set(id, { id, k: e.fiche || null, ...e });
    return [...out.values()].map(x => ({ ...x, lu: LUS.includes(x.s) }));
  }
  // `dec` : décalage retenu avec « Je suis à jour » quand MangaBaka numérote autrement (webtoons à saisons, One-Punch Man…)
  const brut = x => Math.max((x.k || {}).dc || 0, (x.k || {}).ch || 0), decale = x => !!brut(x) && x.ch != null && brut(x) + (x.dec || 0) < x.ch;
  // Titre trouvé par la recherche, pas encore passé par le robot : sa fiche vient en direct de MangaBaka (un appel par titre), mêmes champs que le robot
  const ETATS = { completed: "fini", cancelled: "fini", hiatus: "pause", releasing: "cours" }, TYPES_MB = { manga: "manga", manhwa: "manhwa", manhua: "manhua" };
  const GENRES_MB = { "sci-fi": "Sci-Fi", "school life": "School", yaoi: "Boys Love", "shounen ai": "Boys Love", yuri: "Girls Love", "shoujo ai": "Girls Love" }, titreG = g => g.toLowerCase().replace(/(^|[\s-])\w/g, c => c.toUpperCase()).replace(" Of ", " of ");
  function depuisMB(d, k) {
    const s = d.source || {}, tags = d.tags_v2 || [], gs = (d.genres || []).length ? d.genres : tags.filter(t => t.is_genre).map(t => t.name), t = String(d.description || "").replace(/<[^>]+>|\(Source:[^)]*\)/g, "").replace(/\s+/g, " ").trim(), n = d.rating ? Math.round(d.rating * 10) / 100 : null;
    const f = { ty: TYPES_MB[d.type] || "autre", a: d.year, d: (d.published || {}).start_date, et: ETATS[d.status] || "cours", dc: parseInt(d.total_chapters, 10) || null, ap: (s.anime_planet || {}).rating, u: d.canonical_url, img: ((d.cover || {}).x250 || {}).x1,
      g: [...new Set([...gs.map(g => g.replace(/_/g, " ")).map(g => GENRES_MB[g.toLowerCase()] || titreG(g)), ...(k.src ? tags.filter(t => ["defining", "core"].includes(t.weight)).map(t => GENRES_MB[t.name.toLowerCase()] || t.name).filter(g => /^(Boys|Girls) Love$/.test(g)) : [])])], th: [...tags.filter(t => ["defining", "core"].includes(t.weight)).map(t => t.name.toLowerCase()), ...(d.authors || []).map(a => "@" + a)], r: t.length > 260 ? t.slice(0, 260).replace(/ \S*$/, "…") : t };
    return { ...k, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v != null && v !== "")), ...(k.src && n ? { n, c: k.x ? (r => (r * n + 14.2) / (r + 2))(Object.values(s).filter(v => v && v.rating).length) : n } : {}) };   // 18+ : même resserrement que le robot
  }
  const demandes = new Set(), legere = x => x.k && !x.k.u && /^[mub]:\d+$/.test(x.id) && !demandes.has(x.id);
  async function completer(x) {
    if (!legere(x)) return;
    demandes.add(x.id); const [q, n] = x.id.split(":");
    try {
      const r = await fetch("https://api.mangabaka.org/v1/" + (q === "b" ? `series/${n}` : q === "m" ? `source/my-anime-list/${n}` : `source/manga-updates/${BigInt(n).toString(36)}`)); if (!r.ok) return;
      const j = (await r.json()).data, d = j && (Array.isArray(j) ? j[0] : Array.isArray(j.series) ? j.series[0] : j.series || j); if (!d || !d.id) return;
      D.directs[x.id] = depuisMB(d, x.k); cacher();
      const fin = () => { const a = document.activeElement; if (a && a.dataset.mchg) return setTimeout(fin, 1500); rendre(); if (!D.parId.get(x.id).k.u) D.parId.set(x.id, { ...x, k: D.directs[x.id] }); const o = $("#ficheCorps [data-mid]"); if ($("#ficheDlg").open && o && o.dataset.mid === x.id) fiche(x.id); };   // jamais pendant qu'il saisit un chapitre
      fin();
    } catch { /* hors ligne : le robot complétera */ }
  }
  const dernier = x => (brut(x) && !decale(x) ? brut(x) + (x.dec || 0) : 0);
  const retard = x => (x.ch == null || !dernier(x) ? 0 : Math.max(0, dernier(x) - x.ch));
  // Une œuvre terminée n'accumulera plus de chapitres : ce qui reste est à rattraper, même sous le seuil
  const aRattraper = x => x.s === "encours" && retard(x) > 0 && (retard(x) >= RETARD || (x.k || {}).et === "fini");
  function passe(k, f) {
    if (f.genres.length && !f.genres.some(g => (k.g || []).includes(g))) return false;
    if (f.etat && (f.etat === "fini") !== (k.et === "fini")) return false;
    return !f.sortie || (f.sortie === "an" ? (k.d || "") >= new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10) && k.d <= jour() : f.sortie === "2020" ? k.a >= 2020 : f.sortie === "2010" ? k.a >= 2010 && k.a < 2020 : k.a < 2010);
  }
  const pour = x => (x.pv ? x.pv.prevu : (x.k && x.k.c) || 0), chiffre = x => dec(pour(x), x.pv ? 1 : 2);
  // « Populaires » : strict, seulement les titres dont un chapitre est sorti depuis moins de `jours` jours (0 = tous), comme les séries. « Meilleurs » : ses titres à lire et à rattraper y sont toujours. « Moins d'un an » : seuil plus souple
  function selection(xs, vue, recents, jours = 0) {
    const min = jours && xs.some(x => x.k && x.k.de) ? new Date(Date.now() - jours * 864e5).toISOString().slice(0, 10) : "";
    const ok = vue === "populaires" ? x => x.k.w > 0 && (x.k.de || "") >= min : x => (recents ? x.k.n >= 7 && (x.k.x || x.k.v >= 150) : x.k.x ? x.k.c >= 7.2 : x.k.c >= 7.5 && !x.k.src) || x.s === "envie" || aRattraper(x);
    return xs.filter(x => x.k && x.s !== "non" && ok(x)).sort(vue === "populaires" ? (a, b) => b.k.w - a.k.w : (a, b) => pour(b) - pour(a));
  }

  // Chapitres préférés, écrits comme dans son sheet : « 8, 11+ » (demande de Gaylor, 26/12/2026). « + » : à partir de ce chapitre
  const lireFav = t => { const m = new Map(); for (const [, n, p] of String(t || "").matchAll(/(\d+(?:\.\d+)?)\s*(\+?)/g)) m.set(+n, !!p); return [...m].sort((a, b) => a[0] - b[0]).map(([n, p]) => ({ n, p })); };
  const ecrireFav = l => l.map(f => f.n + (f.p ? "+" : "")).join(", ");
  const mettreFav = (t, n, p) => ecrireFav([...lireFav(t).filter(f => f.n !== n), { n, p }].sort((a, b) => a.n - b.n));
  // Lien collé par Gaylor pour un chapitre préféré : `ln` = { numéro: adresse }. Vide -> "", refusé -> null
  function lireLien(t) { t = String(t || "").trim(); if (!t) return ""; try { const u = new URL(/^[a-z][a-z\d+.-]*:/i.test(t) ? t : "https://" + t); return /^https?:$/.test(u.protocol) && u.hostname.includes(".") ? u.href : null; } catch { return null; } }
  const mettreLien = (ln, avant, n, url) => { const r = { ...ln }; delete r[avant]; if (url) r[n] = url; return r; };
  // Même adresse pour un autre chapitre (demande de Gaylor, 27/12/2026 : « …/chapter-23/ », seul le numéro change). Le numéro doit finir l'adresse, sinon null : pas de lien au hasard
  function lienPour(url, de, n) {
    const m = String(url || "").match(/^(.*?)(\d+(?:([-._])\d+)?)(\/?(?:[?#].*)?)$/), q = String(url || "").match(/^(.*[?&](?:chapter|chapitre|chap|ch|episode|ep|episode_no|no)=)(\d+(?:([-._])\d+)?)((?:[&#].*)?)$/i);
    for (const x of [q, m]) {
      if (!x || !/\/\/[^/]+\//.test(x[1]) || x === m && /[?#]/.test(x[1])) continue;
      let [, avant, num, sep, fin] = x; const lu = t => +t.replace(/[-_]/, ".");
      if (lu(num) !== +de && sep && Number.isInteger(+de) && +num.split(sep)[1] === +de && !/(ch|chap|chapter|chapitre|ep|episode)[-_/]?$/i.test(avant)) { avant += num.slice(0, num.indexOf(sep) + 1); num = num.split(sep)[1]; sep = undefined; }   // « tome-2-23 » : le chapitre est le dernier nombre
      if (lu(num) !== +de) continue;
      const [a, b] = String(n).split("."), large = num.split(/[-._]/)[0]; return avant + (/^0/.test(large) ? a.padStart(large.length, "0") : a) + (b ? (sep || "-") + b : "") + fin;
    }
    return null;
  }
  // Lien d'un chapitre : le sien, sinon celui du chapitre le plus proche, ajusté ; jamais enregistré, donc toujours à jour
  function lienFav(ln, n) {
    const l = ln || {}, sien = lireLien(l[n]); if (sien) return sien;
    for (const k of Object.keys(l).sort((a, b) => Math.abs(a - n) - Math.abs(b - n))) { const u = lireLien(l[k]) && lienPour(lireLien(l[k]), +k, n); if (u) return lireLien(u) || ""; }
    return "";
  }
  // Retirer un chapitre garde son lien si c'est le dernier : il sert de modèle aux autres
  const retirerLien = (ln, n) => (Object.keys(ln || {}).some(k => +k !== n) ? mettreLien(ln, n) : { ...ln });
  const oterFav = (t, n) => ecrireFav(lireFav(t).filter(f => f.n !== n));

  // ---------- affichage ----------
  const reg = () => (typeof S !== "undefined" && S.etat ? S.etat.reglages : {});
  const regler = (c, v) => { S.etat.reglages[c] = v; S.etat.reglages.maj = Date.now(); sauver(); rendre(); };
  const type = () => reg().typeM || "", triPop = () => reg().triPopM || "vues", periode = () => reg().periodeM ?? 31;
  // Genres masqués (demande de Gaylor) : absents de Découvrir et de l'accueil, jamais de ses listes ni de la recherche. Boys love masqué au départ
  const cleG = () => "genresMasquesM" + (x18() ? "18" : ""), masques = () => reg()[cleG()] || ["Boys Love"], masque = (k, l = masques()) => (k.g || []).some(g => l.includes(g));
  const cachee = x => masque(x.k) && (D.vue === "populaires" || !(x.s === "envie" || aRattraper(x)));   // « Meilleurs » garde ses titres
  const img = k => (/^https:/.test(k.img) ? k.img : "https://cdn.myanimelist.net/images/manga/" + k.img);
  const affiche = x => `<div class="affiche">${x.k && x.k.img ? `<img loading="lazy" referrerpolicy="no-referrer" src="${esc(img(x.k))}" alt="" onerror="this.remove()">` : ""}<span>${esc(x.titre)}</span></div>`;
  const chaps = k => { const n = Math.max(k.ch || 0, k.dc || 0); return k.et === "fini" ? `terminé${n ? `, ${ent(n)} chapitres` : ""}` : `${k.et === "pause" ? "en pause" : "en cours"}${n ? `, ${ent(n)} chapitres` : ""}`; };
  const infos = k => [TYPE1[k.ty], k.a, chaps(k)].filter(Boolean).join(" · "), genres = k => (k.g || []).map(g => GENRES[g]).filter(Boolean).join(", ");
  const source = k => { const l = [k.n && (k.src ? `MangaBaka ${dec(k.n, 2)}` : `MyAnimeList ${dec(k.n, 2)} · ${ent(k.v || 0)} votes`), k.ap && `Anime-Planet ${dec(k.ap)}/5`].filter(Boolean); return l.length ? `<div class="sub">${l.join(" · ")}</div>` : ""; };
  const bt = (act, txt, plein, extra = "") => `<button class="btn small${plein ? "" : " ghost"}" data-mact="${act}" ${extra}>${txt}</button>`;
  const blocScore = x => pour(x) ? `<div class="scoreS" title="${x.pv ? "Note prévue pour toi" : "Score public"}">${chiffre(x)}<small>${x.pv ? "/ 10 prévu" : "score"}</small></div>` : "";
  const btNote = x => bt("noter", x.n != null ? `★ ${fmt(x.n)}/10` : "☆ Noter");
  const chapitre = x => `<label class="chap">Lu <input type="number" inputmode="numeric" min="0" step="1" data-mchg="ch" value="${x.ch ?? ""}" aria-label="Dernier chapitre lu de ${esc(x.titre)}">${dernier(x) ? ` / ${ent(dernier(x))}` : ""}</label>${retard(x) || x.ch == null && dernier(x) ? bt("ajour", "À jour", true) : decale(x) && x.k.et !== "fini" ? bt("caler", "Je suis à jour") : ""}`;
  const retardTxt = x => { const r = retard(x), k = x.k || {}; return r ? `<b class="noto">${ent(r)} chapitre${r > 1 ? "s" : ""} à lire</b>${k.et === "fini" ? " · œuvre terminée" : ""}` : [dernier(x) && x.ch != null ? "à jour" : dernier(x) ? "" : decale(x) ? `MangaBaka compte autrement (${ent(brut(x))})` : "dernier chapitre inconnu", k.et === "fini" ? "œuvre terminée" : k.et === "pause" ? "publication en pause" : ""].filter(Boolean).join(" · "); };
  function boutons(x) {
    if (x.s === "encours") return chapitre(x);
    if (x.lu) return btNote(x) + (x.s === "fini" ? "" : bt("commence", "Reprendre"));
    if (x.s === "non") return bt("retablir", "Rétablir");
    return bt("envie", x.s === "envie" ? "✓ À lire" : "+ À lire", x.s === "envie") + bt("commence", "Je lis") + bt("fini", "Déjà lu");
  }
  const carte = (x, rang) => { const k = x.k || {}; return `<li class="card cs" data-mid="${esc(x.id)}">
      <button class="ouvrir" data-mact="fiche" aria-label="Fiche de ${esc(x.titre)}">${affiche(x)}</button>
      <div class="body"><div class="tete"><button class="titreS" data-mact="fiche">${rang ? `<span class="muted">${rang}.</span> ` : ""}${esc(x.titre)}${aRattraper(x) ? ' <span class="badge st">à rattraper</span>' : x.lu && x.s !== "fini" ? ` <span class="badge gray">${LIB[x.s].toLowerCase()}</span>` : ""}</button>${blocScore(x)}</div>
        ${k.to ? `<div class="sub">${esc(k.to)}</div>` : ""}<div class="sub">${esc(x.k ? infos(k) : "Fiche introuvable")}</div>${genres(k) ? `<div class="sub">${esc(genres(k))}</div>` : ""}${source(k)}${k.de && D.ecran === "decouvrir" && D.vue === "populaires" ? `<div class="sub">Dernier chapitre le ${dateFr(k.de)}</div>` : ""}${x.s === "encours" && x.n != null ? `<div class="sub">Ta note : ★ ${fmt(x.n)}/10</div>` : ""}
        <div class="actsS">${boutons(x)}<button class="btn small ghost plusS" data-mact="fiche" aria-label="Plus">⋯</button></div></div></li>`; };
  const cartes = (l, rang) => `<ol class="list grilleS">${l.slice(0, D.limite).map((x, i) => carte(x, rang ? i + 1 : 0)).join("")}</ol>` + (l.length > D.limite ? `<button class="btn ghost more" data-mact="plus">Afficher plus</button>` : "");
  const seg = (nom, choix, actif) => `<div class="seg" role="group">${choix.map(([v, t]) => `<button data-mact="${nom}" data-v="${v}" class="${v === actif ? "on" : ""}" aria-pressed="${v === actif}">${t}</button>`).join("")}</div>`;
  const puce = (act, v, t, on) => `<button class="chip${on ? " on" : ""}" data-mact="${act}" data-v="${esc(v)}">${esc(t)}</button>`;
  const vide = (t, b = "") => `<p class="empty">${t} ${b}</p>`;

  function panneau() {
    const f = D.filtres, nb = f.genres.length + !!f.sortie + !!f.etat, m = masques(), nbG = new Map();
    for (const x of D.xs) for (const g of (x.k && x.k.g) || []) nbG.set(g, (nbG.get(g) || 0) + 1);
    const masquables = [...nbG].filter(([g, n]) => !m.includes(g) && (n >= 5 || GENRES[g])).map(([g]) => g).sort((a, b) => nomG(a).localeCompare(nomG(b)));
    return `<button class="btn small ghost ouvreF" data-mact="panneau">Filtres${nb ? ` · ${nb}` : ""}</button><div class="panneau${D.ouvert ? " on" : ""}">
      <h4>Genre</h4><div class="chips">${Object.entries(GENRES).filter(([g]) => !m.includes(g)).map(([g, t]) => puce("genre", g, t, f.genres.includes(g))).join("")}</div>
      <h4>Publication</h4><div class="chips">${[["", "Toutes"], ["fini", "Terminée"], ["cours", "En cours"]].map(([v, t]) => puce("etat", v, t, f.etat === v)).join("")}</div>
      <h4>Début</h4><div class="chips">${[["", "Tous"], ["an", "Moins d'un an"], ["2020", "Depuis 2020"], ["2010", "2010-2019"], ["avant", "Avant 2010"]].map(([v, t]) => puce("sortie", v, t, f.sortie === v)).join("")}</div>
      ${nb ? `<button class="lien" data-mact="effacer">Effacer les filtres</button>` : ""}
      <h4>Genres masqués <span class="hint">gardés en mémoire</span></h4><div class="chips">${m.map(g => puce("demasquer", g, nomG(g) + " ✕", true)).join("")}
        <select id="masquerG" aria-label="Masquer un genre"><option value="">+ Masquer…</option>${masquables.map(g => `<option value="${esc(g)}">${esc(nomG(g))}</option>`).join("")}</select></div></div>`;
  }
  function decouvrir() {
    const pop = D.vue === "populaires", tout = selection(D.xs, D.vue, D.filtres.sortie === "an", periode()).filter(x => !cachee(x) && passe(x.k, D.filtres) && (!type() || x.k.ty === type()));
    if (pop && triPop() === "score") tout.sort((a, b) => pour(b) - pour(a));
    const deja = tout.filter(x => x.lu && !aRattraper(x)), l = D.lus ? tout : tout.filter(x => !deja.includes(x));
    const aide = pop ? `Les plus populaires d'après <a href="https://mangabaka.org" target="_blank" rel="noopener">MangaBaka</a>, parmi ceux qui ont un chapitre récent.` : x18() ? `Les mieux notés de MangaBaka${D.gouts ? `, classés par note prévue d'après tes ${D.gouts.N} notes 18+` : ""}.` : D.gouts ? `Les mieux notés de MyAnimeList, classés par note prévue d'après tes ${D.gouts.N} notes (mangas, animés, séries et films).` : "Les mieux notés de MyAnimeList, note tirée vers 7 quand il y a peu de votes.";
    return `<div class="decouvrir"><aside>${panneau()}</aside><div>${seg("vueD", [["populaires", "Populaires"], ["meilleurs", "Meilleurs"]], D.vue)}
      <div class="chips periode"><span class="sub">Type :</span>${Object.entries(TYPES).map(([v, t]) => puce("type", v, t, type() === v)).join("")}</div>
      ${pop ? `<div class="chips periode"><span class="sub">Dernier chapitre sorti depuis :</span>${PERIODES.map(([v, t]) => puce("periode", String(v), t, periode() === v)).join("")}</div><div class="chips periode"><span class="sub">Trier par :</span>${[["vues", "Popularité"], ["score", "Score"]].map(([v, t]) => puce("triPop", v, t, triPop() === v)).join("")}</div>` : ""}
      <p class="meta">${aide}<br>${l.length} titres${deja.length ? ` · ${deja.length} déjà lus ou en cours ${D.lus ? "affichés" : "masqués"} · <button class="lien" data-mact="dejaLus">les ${D.lus ? "masquer" : "afficher"}</button>` : ""}</p>
      ${l.length ? cartes(l, true) : vide(pop && periode() ? "Aucun titre avec ces filtres sur cette période." : "Aucun titre avec ces filtres.", `<button class="lien" data-mact="effacer">Effacer les filtres</button>`)}</div></div>`;
  }
  const ligne = x => `<li class="ligneS" data-mid="${esc(x.id)}"><button class="ouvrir" data-mact="fiche" aria-label="Fiche de ${esc(x.titre)}">${affiche(x)}</button><div><button class="titreS" data-mact="fiche">${esc(x.titre)}</button><div class="sub">${retardTxt(x)}</div><div class="actsS">${x.s === "encours" ? chapitre(x) : bt("commence", "Reprendre")}${adulte(x) ? bt("fav", "♡ Chapitre") : ""}</div></div><span class="meta">${x.n != null ? `★ ${fmt(x.n)}` : ""}</span></li>`;
  function suivi() {
    const cours = D.xs.filter(x => x.s === "encours").sort((a, b) => retard(b) - retard(a) || (b.n || 0) - (a.n || 0)), r = cours.filter(aRattraper).sort((a, b) => (b.n || 0) - (a.n || 0) || retard(b) - retard(a));
    const sec = (titre, hint, l) => l.length ? `<h2>${titre} <span class="hint">${hint}</span></h2><ul class="plain">${l.map(ligne).join("")}</ul>` : "";
    return (sec("À rattraper", `${RETARD} chapitres ou plus, ou œuvre terminée`, r) + sec("En cours", "", cours.filter(x => !aRattraper(x))) + sec("En pause", "", D.xs.filter(x => x.s === "pause"))) || vide("Aucune lecture en cours. Touche « Je lis » sur un titre pour le suivre.");
  }
  function mes() {
    const tri = (a, b) => (b.n ?? -1) - (a.n ?? -1) || pour(b) - pour(a), l = { avoir: D.xs.filter(x => x.s === "envie" || aRattraper(x)).sort((a, b) => pour(b) - pour(a)),
      cours: D.xs.filter(x => x.s === "encours" || x.s === "pause").sort(tri), lus: D.xs.filter(x => x.s === "fini").sort(tri), ecartes: D.xs.filter(x => x.s === "non" || x.s === "arret") }, doutes = D.xs.filter(x => x.doute && x.s !== "non");
    return seg("vueM", [["avoir", `À lire ${l.avoir.length}`], ["cours", `En cours ${l.cours.length}`], ["lus", `Lus ${l.lus.length}`], ["ecartes", `Arrêtés ${l.ecartes.length}`]], D.mes) +
      (doutes.length ? `<details class="bloc"><summary>${doutes.length} titre(s) à vérifier</summary><ul class="plain">${doutes.map(x => `<li data-mid="${esc(x.id)}"><strong>${esc(x.titre)}</strong><span class="lacts">${x.doute.map(c => bt("choix", `${esc(c.t)} (${c.a || "?"}, ${(TYPE1[c.ty] || "").toLowerCase()})`, false, `data-v="${esc(c.id)}"`)).join("")}${bt("lien", "Coller un lien MyAnimeList")}</span></li>`).join("")}</ul></details>` : "") +
      (l[D.mes].length ? cartes(l[D.mes]) : vide({ avoir: "Ta liste est vide.", cours: "Aucune lecture en cours.", lus: "Aucun titre lu.", ecartes: "Aucun titre arrêté." }[D.mes]));
  }
  function rendre() {
    const el = $("#mangasCorps"), accueil = $("#accueilMangas"), nbEl = $("#nbMangas");
    if (document.activeElement && document.activeElement.dataset.mchg && el.contains(document.activeElement)) document.activeElement.blur();
    if (!D.pret || !D.robot || !D.cat.length) {
      const co = D.m && D.m.NU.user; accueil.innerHTML = nbEl.innerHTML = "";
      el.innerHTML = vide(!co && !D.pret ? `Tes mangas sont privés : <button class="lien" data-mact="connexion">connecte-toi</button> pour les voir.` : D.pret ? "Le robot prépare le catalogue de mangas. Reviens dans une vingtaine de minutes." : "Chargement de tes mangas…"); return;
    }
    const ids = new Set(D.cat.map(k => k.id)); D.xs = fusion(D.liste, D.robot, D.etat, [...D.cat, ...Object.values(D.directs || {}).filter(k => !ids.has(k.id) && D.etat[k.id])]); D.tous = D.xs; D.parId = new Map(D.tous.map(x => [x.id, x]));
    const normaux = D.tous.filter(x => !adulte(x)), adultes = D.tous.filter(adulte), g = Gouts.predire("manga", normaux), g18 = Gouts.predire("manga18", adultes);
    D.xs = x18() ? adultes : normaux; D.gouts = x18() ? g18 : g;
    const past = (n => n ? ` <span class="pastille">${n}</span>` : "")(D.xs.filter(aRattraper).length), nbN = normaux.filter(aRattraper).length, rail = selection(normaux, "populaires", false, periode()).filter(x => !x.s && !masque(x.k, reg().genresMasquesM || ["Boys Love"]) && (!type() || x.k.ty === type())).slice(0, 14);
    nbEl.innerHTML = nbN ? ` <span class="pastille">${nbN}</span>` : ""; D.tous.filter(x => x.s && legere(x)).slice(0, 5).forEach(completer);
    accueil.innerHTML = rail.length ? `<h2 class="gap">Mangas et webtoons populaires <button class="lien" data-mact="allerD">Tout voir</button></h2><div class="rail">${rail.map(x => `<button class="vign" data-mact="fiche" data-mid="${esc(x.id)}">${affiche(x)}<span class="sub"><b class="noto">${pour(x) ? chiffre(x) : ""}</b> · ${x.k.a || ""}</span></button>`).join("")}</div>` : "";
    el.innerHTML = `<div class="chips" role="group" aria-label="Type de lectures">${puce("monde", "", "Normal", !x18())}${puce("monde", "x", "18+", x18())}</div><nav class="sousnav">${[["decouvrir", "Découvrir"], ["suivi", "Suivi" + past], ["mes", "Mes mangas"], ...(x18() ? [["favoris", "Favoris"]] : []), ["gouts", "Goûts"]].map(([v, t]) => `<button data-mact="ecran" data-v="${v}" class="${v === D.ecran ? "on" : ""}">${t}</button>`).join("")}</nav><button class="champ" data-mact="chercher">${LOUPE} Rechercher un manga ou un webtoon…</button>` +
      { decouvrir, suivi, mes, favoris, gouts: () => MesGouts.html(x18() ? "manga18" : "manga") }[D.ecran]() +
      `<p class="meta pied">Popularité, chapitres et étiquettes : <a href="https://mangabaka.org" target="_blank" rel="noopener">MangaBaka</a> et ses sources, dont <a href="https://www.anime-planet.com" target="_blank" rel="noopener">Anime-Planet</a>. Notes, images et résumés : <a href="https://myanimelist.net" target="_blank" rel="noopener">MyAnimeList</a> (API officielle). Certaines dates : <a href="https://www.mangaupdates.com" target="_blank" rel="noopener">MangaUpdates</a>. Mis à jour le ${new Date(D.robot.maj).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" })}.</p>`;
  }

  // ---------- chapitres préférés (18+) ----------
  // Un numéro = un bouton : il ouvre la petite fenêtre pour le corriger ou le retirer. « À relire » est dans la fiche, pour alléger la liste
  const pucesFav = (x, fiche) => `<div class="favs">${lireFav(x.hl).map(f => { const t = `${f.n}${f.p ? "<b>+</b>" : ""}`, dit = `hapitre ${f.n}${f.p ? " et suivants" : ""}`, url = lienFav(x.ln, f.n);
    return url ? `<span class="fav lie"><a href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="Ouvrir le c${dit}">${t} <i>↗</i></a>${fiche ? `<button data-mact="favModif" data-v="${f.n}" aria-label="Modifier le c${dit}">✎</button>` : ""}</span>` : `<button class="fav" data-mact="favModif" data-v="${f.n}" aria-label="C${dit}, modifier ou ajouter un lien">${t}</button>`; }).join("")}<button class="fav ajout" data-mact="fav" aria-label="Ajouter un chapitre préféré à ${esc(x.titre)}">♡ Ajouter</button>${fiche && x.s === "fini" ? x.rl ? bt("relu", "✓ Relu") : bt("relire", "↻ À relire") : ""}</div>`;
  const ligneFav = x => `<li class="carteFav" data-mact="fiche" data-mid="${esc(x.id)}"><button class="ouvrir" data-mact="fiche" aria-label="Fiche de ${esc(x.titre)}">${affiche(x)}</button><div><div class="teteFav"><button class="titreS" data-mact="fiche">${esc(x.titre)}</button>${x.n != null ? `<span class="meta">★ ${fmt(x.n)}</span>` : ""}</div><div class="sub">${x.s === "fini" ? `Fini${x.rl ? ` · <b class="relire">↻ à relire</b>` : ""}` : `${LIB[x.s]}${x.ch ? `, chapitre ${ent(x.ch)}` : ""}`}</div>${pucesFav(x)}</div></li>`;
  function favoris() {
    const lus = D.xs.filter(x => x.lu).sort((a, b) => (b.n ?? -1) - (a.n ?? -1) || a.titre.localeCompare(b.titre, "fr")), oui = lus.filter(x => (x.rl && x.s === "fini") || lireFav(x.hl).length);
    const sans = lus.filter(x => !oui.includes(x));
    return `<p class="meta">Tes chapitres préférés. « + » = à partir de ce chapitre. ↗ = ouvre le chapitre. Touche la carte pour modifier les chapitres et leurs liens.</p>` + (oui.length ? `<ul class="plain grilleFav">${oui.map(ligneFav).join("")}</ul>` : vide("Aucun chapitre marqué. Touche « ♡ Ajouter » sur un titre.")) +
      (sans.length ? `<details class="bloc" ${D.sansFav ? "open" : ""}><summary data-mact="sansFav">${sans.length} titre${sans.length > 1 ? "s" : ""} sans chapitre marqué</summary>${D.sansFav ? `<ul class="plain grilleFav">${sans.map(ligneFav).join("")}</ul>` : ""}</details>` : "");
  }
  // Marque un chapitre, proposé d'office : celui où il en est
  // « lien ajusté pour 3 autres chapitres » : ceux qui n'en avaient pas et en ont un grâce à celui-ci
  const ajustes = (x, hl, ln) => { const k = lireFav(hl).filter(f => !lienFav(x.ln, f.n) && !(ln || {})[f.n] && lienFav(ln, f.n)).length; return k ? `, lien ajusté pour ${k} autre${k > 1 ? "s" : ""} chapitre${k > 1 ? "s" : ""}` : ""; };
  function marquer(x, n, p, hl, ln) { hl = mettreFav(hl, n, p); majPuces(x, { hl, ln }, `${x.titre} : chapitre ${n}${p ? "+" : ""} marqué${ajustes(x, hl, ln)}`); }
  const demanderFav = x => demanderNombre({ titre: x.titre, question: "Quel chapitre as-tu adoré ?", valeur: x.ch, max: dernier(x), plus: true, ok: (n, p, url) => n > 0 && marquer(x, n, p, x.hl, url ? mettreLien(x.ln, n, n, url) : { ...x.ln }) });
  const modifierFav = (x, f) => f && demanderNombre({ titre: x.titre, question: "Chapitre préféré", valeur: f.n, max: dernier(x), plus: true, coche: f.p, lien: (x.ln || {})[f.n], auto: lienFav(x.ln, f.n),
    ok: (n, p, url) => n > 0 && marquer(x, n, p, oterFav(x.hl, f.n), mettreLien(x.ln, f.n, n, url && n !== f.n && url === lireLien((x.ln || {})[f.n]) ? lienPour(url, f.n, n) || url : url)), oter: () => majPuces(x, { hl: oterFav(x.hl, f.n), ln: retirerLien(x.ln, f.n) }, `${x.titre} : chapitre ${f.n} retiré`) });
  // `rl` : à relire une fois fini (rien ne s'affiche avant), pour être sûr de n'avoir raté aucun super chapitre (« @ » dans son sheet)
  function majPuces(x, chgt, msg) { maj(x, chgt, msg); if ($("#ficheDlg").open && $("#ficheCorps [data-mid]")) fiche(x.id); }

  // ---------- fiche ----------
  function fiche(id) {
    const x = D.parId.get(id); if (!x) return;
    const k = x.k || {}, dlg = $("#ficheDlg"), auteurs = [...new Set((k.th || []).filter(t => t[0] === "@").map(t => t.slice(1)))].slice(0, 3).join(", ");
    const acts = [!x.s || x.s === "non" ? bt("envie", "+ À lire") : "", x.s === "envie" ? bt("retablir", "Retirer de ma liste") : "", x.s !== "encours" ? bt("commence", x.lu ? "Je le reprends" : "Je le lis") : bt("pause", "En pause"), x.lu ? btNote(x) : "", x.s !== "fini" ? bt("fini", x.lu ? "J'ai fini" : "Déjà lu") : "",
      x.s === "encours" || x.s === "pause" ? bt("arret", "J'arrête") : "", x.lu ? bt("retablir", "Pas lu") : x.s !== "non" ? bt("non", "Pas pour moi") : bt("retablir", "Rétablir")].join("");
    const liens = [id[0] === "m" ? `<a href="https://myanimelist.net/manga/${esc(id.slice(2))}" target="_blank" rel="noopener">Voir sur MyAnimeList</a>` : "", /^https:\/\/mangabaka\.org\//.test(k.u || "") ? `<a href="${esc(k.u)}" target="_blank" rel="noopener">MangaBaka</a>` : ""].filter(Boolean).join(" · ");
    $("#ficheCorps").innerHTML = `<div class="ficheS" data-mid="${esc(id)}"><div class="haut">${affiche(x)}<div><div class="tete"><h3>${esc(x.titre)}</h3>${blocScore(x)}</div>
        ${k.to ? `<div class="sub">${esc(k.to)}</div>` : ""}<div class="sub">${esc([infos(k), genres(k)].filter(Boolean).join(" · "))}</div>${auteurs ? `<div class="sub">De ${esc(auteurs)}</div>` : ""}${source(k)}${x.s ? `<span class="badge st">${LIB[x.s]}</span>` : ""}</div></div>
      ${x.pv ? Gouts.expliquer(x, adulte(x) ? "manga18" : "manga") : ""}${k.r ? `<p><span class="badge gray">EN</span> ${esc(k.r)}</p>` : ""}
      ${adulte(x) && x.lu ? `<p class="sub">Chapitres préférés</p>${pucesFav(x, true)}` : ""}${x.lu && x.s !== "fini" ? `<p class="sub">${retardTxt(x)}</p><div class="actsS">${chapitre(x)}</div>` : ""}<div class="actsS">${acts}</div><p class="sub">${liens}</p></div>`;
    if (!dlg.open) dlg.showModal();
    completer(x);
  }

  // ---------- recherche ----------
  // Rang d'un titre pour une recherche : 3 = exactement ce titre, 2 = il commence ainsi, 1 = tous les mots y sont, 0 = non. t2 : le titre alternatif reconnu
  const NETS = new Map(), net = t => { let v = NETS.get(t); if (v == null) NETS.set(t, v = " " + t.split("|").map(plat).join("| ")); return v; };   // titres nettoyés une seule fois : la recherche reste rapide à chaque lettre
  function trouver(q, titres, alt) {
    const p = plat(q), m = p.split(" ").filter(Boolean), colle = p.replace(/ /g, ""); let best = 0, t2 = "";
    if (!m.length) return { r: 0, t2 };
    const note = t => { const y = t ? net(t) : " ", x = y.slice(1); return !x ? 0 : x === p || (colle.length > 3 && x.replace(/ /g, "") === colle) ? 3 : x.startsWith(p) ? 2 : m.every(w => y.includes(" " + w)) ? 1 : 0; };
    for (const t of titres) best = Math.max(best, note(t));
    const A = best < 3 && alt ? net(alt) : ""; if (A && (m.every(w => A.includes(" " + w)) || (colle.length > 3 && A.replace(/ /g, "").includes(colle)))) for (const t of alt.split("|")) { const n = note(t); if (n > best) { best = n; t2 = t; } }
    return { r: best, t2 };
  }
  function chercher(q) {
    const res = $("#rechRes"); if (!plat(q)) return void (res.innerHTML = "");
    const n = (q.match(/myanimelist\.net\/manga\/(\d+)/) || [])[1], lien = n && "m:" + n, noms = (x18() ? D.noms18 : D.noms) || {}, par = new Map();
    const tri = l => l.map((o, i) => ({ ...o, i })).sort((a, b) => b.r - a.r || a.i - b.i);   // à égalité : l'ordre de popularité
    const miens = tri(D.xs.filter(x => x.s && x.s !== "non").map(x => ({ x, ...(lien ? { r: x.id === lien ? 3 : 0, t2: "" } : trouver(q, [x.titre, x.k && x.k.to], noms[x.id])) })).filter(o => o.r)).slice(0, 8), pris = new Set(miens.map(o => o.x.id));
    const autres = tri(((x18() ? D.index18 : D.index) || []).filter(i => !pris.has(i[0])).map(i => ({ i0: i, ...(lien ? { r: i[0] === lien ? 3 : 0, t2: "" } : trouver(q, [i[1], i[5]], noms[i[0]])) })).filter(o => o.r)).slice(0, 20).map(({ i0: i, t2 }) => {
      const x = D.parId.get(i[0]) || { id: i[0], titre: i[1], s: null, k: { id: i[0], t: i[1], to: i[5], a: i[2], n: i[3], v: i[4], ty: i[6], ...(x18() ? { x: 1 } : {}), ...(i[7] ? { src: "b", c: i[3] } : { c: score(i[3], i[4]) }) } }; D.parId.set(i[0], x); return { x, t2 }; });
    const li = ({ x, t2 }) => { const autre = t2 || (x.k && x.k.to); return `<li><button class="resu" data-mact="fiche" data-mid="${esc(x.id)}"><span>${esc(x.titre)}${autre ? ` <span class="muted">(${esc(autre)})</span>` : ""} <span class="meta">${x.k && x.k.a || ""}</span></span><span class="meta">${x.s ? LIB[x.s] : pour(x) ? chiffre(x) : ""}</span></button></li>`; };
    res.innerHTML = (miens.length ? `<h4>Mes mangas</h4><ul class="plain">${miens.map(li).join("")}</ul>` : "") + (autres.length ? `<h4>Tous les titres</h4><ul class="plain">${autres.map(li).join("")}</ul>` : (x18() ? D.index18 : D.index) ? (miens.length ? "" : vide("Aucun titre trouvé. Tu peux aussi coller un lien MyAnimeList.")) : vide(attenteIndex(D, "data-mact")));
  }
  async function ouvrirRecherche() {
    if (!D.pret) return $("#cloudBtn").click();
    const dlg = $("#rechDlg"); dlg.dataset.m = "mangas"; $("#rechTxt").placeholder = "Titre, titre alternatif ou lien MyAnimeList…"; $("#rechRes").innerHTML = ""; if (!dlg.open) dlg.showModal(); $("#rechTxt").focus(); D.rate = false;
    const x = x18(), nom = x ? "manga18" : "manga", cle = x ? "index18" : "index", cleN = x ? "noms18" : "noms", maj = D.catMaj, encore = () => { if (dlg.open && dlg.dataset.m === "mangas" && x === x18()) chercher($("#rechTxt").value); };
    encore(); if (D[cle] && D.indexMaj[cle] === maj) return;   // un index d'hier reste utilisable pendant que le nouveau arrive
    try { const p = await lireIndex(D, nom + "_index"); D[cle] = p.donnees; D.indexMaj[cle] = maj; encore();
      Promise.all(Array.from({ length: p.noms || 0 }, (_, i) => lireIndex(D, `${nom}_noms${i}`))).then(l => { D[cleN] = Object.assign({}, ...l.map(o => o.donnees)); encore(); }).catch(() => {});   // titres alternatifs : en plus, un raté ne bloque rien
    } catch { D.rate = !D[cle]; encore(); }
  }

  // ---------- actions ----------
  function maj(x, chgt, msg) {
    const avant = D.etat[x.id], e = { ...(avant || {}), ...chgt, titre: x.titre, maj: Date.now() };
    if (x.k) { const { r, w, th, ...f } = x.k; e.fiche = JSON.parse(JSON.stringify(f)); }   // garde la fiche si le titre quitte le catalogue
    ecrire(x.id, e); toast(msg, () => ecrire(x.id, avant || null));
  }
  function ecrire(id, e) {
    if (e) D.etat[id] = e; else delete D.etat[id];
    rendre(); cacher();
    if (!D.m || !D.m.NU.user) { Attente.mettre("manga", { [id]: e }); return toast("Gardé sur cet appareil, envoyé dès la connexion"); }
    D.m.ecrireEtats("manga", { [id]: e }).catch(err => toast("Non enregistré : " + (err.message || err)));
  }
  async function lier(x, lien) {
    const liste = D.liste.map(t => t.cle === x.cle ? { ...t, lien } : t);
    try { await D.m.ecrireListe("manga", liste); } catch (e) { return toast("Non enregistré : " + (e.message || e)); }
    D.liste = liste; const f = D.robot.fiches.find(f => f.cle === x.cle), k = D.cat.find(k => k.id === lien); if (f && k) { f.id = lien; f.confiance = "manuel"; }
    const e = D.etat[x.id]; if (k && e) { delete D.etat[x.id]; ecrire(lien, { ...e, titre: k.t }); D.m.ecrireEtats("manga", { [x.id]: null }).catch(() => {}); }   // ce qu'il avait déjà noté suit la fiche
    rendre(); cacher(); toast(k ? `${x.titre} relié à ${k.t}` : "Lien enregistré : la fiche sera complétée au prochain passage du robot");
  }
  function noter(x, chgt = {}) {
    const autres = D.xs.filter(y => y.id !== x.id && y.lu && y.n != null).map(y => ({ id: y.id, title: y.titre, note: y.n })).sort((p, q) => q.note - p.note);
    demanderNote(x.id, false, { titre: x.titre, note: x.n, notes: autres, ok: n => maj(x, { ...chgt, n }, `${x.titre} : ${n}/10`) });
  }
  // « Je le lis » : demande tout de suite le chapitre (demande de Gaylor). Vide = pas encore commencé
  let demande = null;   // aussi utilisé par livres.js (tomes)
  const demanderChapitre = x => demanderNombre({ titre: x.titre, question: "À quel chapitre en es-tu ?", valeur: x.ch, max: dernier(x), ok: ch => commencer(x, ch) });
  function repondre(n) { const d = demande; demande = null; $("#chapDlg").close(); if (d) d.ok(n, $("#chapPlus").checked, lireLien($("#chapLien").value)); }
  function demanderNombre(d) {
    demande = d; const max = d.max, i = $("#chapNb");
    $("#chapTitre").textContent = d.titre; $("#chapQ").textContent = d.question; i.value = d.valeur || ""; $("#chapMax").textContent = max ? `/ ${ent(max)}` : "";
    $("#chapJour").hidden = !max || !!d.plus; $("#chapPlusL").hidden = $("#chapLienL").hidden = !d.plus; $("#chapLien").value = d.lien || ""; $("#chapLien").placeholder = d.auto || "https://"; $("#chapLien").setCustomValidity(""); $("#chapPlus").checked = !!d.coche; $("#chapOter").hidden = !d.oter; i.step = d.plus ? "any" : "1"; $("#chapDlg").showModal(); i.focus(); i.select();
  }
  function commencer(x, ch) {
    const fin = x.s !== "fini" && ch > 0 && x.k && x.k.et === "fini" && dernier(x) && ch >= dernier(x);
    maj(x, { s: fin ? "fini" : "encours", ch }, `${x.titre} : ${fin ? "terminé" : ch ? `en cours, chapitre ${ch}` : "en cours"}`);
  }
  function lireChapitre(x, ch) {
    if (!Number.isInteger(ch) || ch < 0 || ch === x.ch) return rendre();
    const fin = x.k && x.k.et === "fini" && dernier(x) && ch >= dernier(x);
    maj(x, { ch, s: fin ? "fini" : x.s }, `${x.titre} : ${fin ? "terminé" : `chapitre ${ch}`}`);
  }
  function masquer(l) { D.filtres.genres = D.filtres.genres.filter(g => !l.includes(g)); regler(cleG(), l); }
  const vers = (c, v) => { D[c] = v; D.limite = PAS; rendre(); };
  const NAV = {
    monde: v => { D.monde = v; if (!v && D.ecran === "favoris") D.ecran = "mes"; D.filtres = { genres: [], sortie: "", etat: "" }; vers("limite", PAS); scrollTo(0, 0); },
    connexion: () => $("#cloudBtn").click(), plus: () => { D.limite += PAS; rendre(); }, ecran: v => { vers("ecran", v); scrollTo(0, 0); }, vueD: v => vers("vue", v), vueM: v => vers("mes", v),
    dejaLus: () => { D.lus = !D.lus; rendre(); }, panneau: () => { D.ouvert = !D.ouvert; rendre(); }, chercher: () => ouvrirRecherche(),
    genre: v => { const g = D.filtres.genres, i = g.indexOf(v); i < 0 ? g.push(v) : g.splice(i, 1); rendre(); }, sortie: v => { D.filtres.sortie = v; rendre(); }, etat: v => { D.filtres.etat = v; rendre(); },
    type: v => regler("typeM", v), periode: v => regler("periodeM", +v), demasquer: v => masquer(masques().filter(g => g !== v)), triPop: v => regler("triPopM", v), effacer: () => { D.filtres = { genres: [], sortie: "", etat: "" }; type() ? regler("typeM", "") : rendre(); },
    sansFav: () => { D.sansFav = !D.sansFav; rendre(); }, allerD: () => { D.monde = ""; D.vue = "populaires"; vers("ecran", "decouvrir"); choisirMedia("mangas"); },
  };
  function action(b) {
    const act = b.dataset.mact, v = b.dataset.v;
    if (NAV[act]) return NAV[act](v);
    const porteur = b.closest("[data-mid]"), x = porteur && D.parId.get(porteur.dataset.mid); if (!x) return;
    if (act === "fiche") return fiche(x.id);
    if (act === "fav") return demanderFav(x);
    if (act === "relire" || act === "relu") return majPuces(x, { rl: act === "relire" }, `${x.titre} : ${act === "relire" ? "à relire" : "relu"}`);
    if (act === "favModif") return modifierFav(x, lireFav(x.hl).find(f => f.n === +v));
    for (const d of ["#ficheDlg", "#rechDlg"]) if ($(d).open) $(d).close();
    if (act === "envie") { const off = x.s === "envie"; return maj(x, { s: off ? null : "envie" }, `${x.titre} : ${off ? "retiré" : "à lire"}`); }
    if (act === "ajour") return lireChapitre(x, dernier(x));
    if (act === "caler") return maj(x, { dec: x.ch - brut(x) }, `${x.titre} : à jour au chapitre ${x.ch}, les prochains seront comptés à partir de là`);
    if (act === "commence") return demanderChapitre(x);
    if (act === "pause") return maj(x, { s: "pause" }, `${x.titre} : en pause`);
    if (act === "arret") return maj(x, { s: "arret" }, `${x.titre} : arrêté`);
    if (act === "non") return maj(x, { s: "non" }, `${x.titre} : pas pour moi`);
    if (act === "retablir") return maj(x, { s: null }, `${x.titre} : retiré de la liste`);
    if (act === "fini") return noter(x, { s: "fini", ...(dernier(x) ? { ch: dernier(x) } : {}) });
    if (act === "noter") return noter(x);
    if (act === "choix") return lier(x, v);
    if (act === "lien") { const m = (prompt("Lien MyAnimeList du titre :") || "").match(/manga\/(\d+)/); return m ? lier(x, "m:" + m[1]) : undefined; }
  }

  // ---------- données ----------
  function cacher() { return Coffre.ecrire(CACHE, { liste: D.liste, robot: D.robot, etat: D.etat, cat: D.cat, catMaj: D.catMaj, directs: D.directs }); }
  async function catalogue() {
    if (!D.robot || D.catMaj === D.robot.maj) return;
    const lire = async nom => {
      const [p, t] = await Promise.all([D.m.lirePaquet(nom + "_catalogue"), D.m.lirePaquet(nom + "_themes").catch(() => null)]);
      if (p && t) for (const k of p.donnees) k.th = (t.donnees.th[k.id] || []).map(i => t.donnees.noms[i]);
      return p;
    };
    try { const [p, a] = await Promise.all([lire("manga"), lire("manga18").catch(() => null)]); if (p) { D.cat = [...p.donnees, ...(a ? a.donnees : [])]; D.catMaj = p.maj; cacher(); rendre(); } } catch (e) { toast("Catalogue de mangas indisponible : " + (e.message || e)); }
  }
  // Toutes les étiquettes de MangaBaka (dig/manga_tags, manga18_tags) : lues seulement quand l'écran Goûts les demande. undefined = en cours, null = absentes
  let lecture = "";
  function etiquettes(nom) {
    const maj = (D.robot || {}).maj, t = D.tags;
    if (t.maj === maj && nom in t) return t[nom];
    if (D.m && maj && lecture !== nom + maj) {
      lecture = nom + maj;
      (async () => { const garde = await Coffre.lire("pioche." + nom + "Tags"); return garde && garde.maj === maj ? garde.d : D.m.lirePaquet(nom + "_tags").then(p => { if (p) Coffre.ecrire("pioche." + nom + "Tags", { maj, d: p.donnees }); return p && p.donnees; }); })()
        .catch(() => null).then(d => { if (D.tags.maj !== maj) D.tags = { maj }; D.tags[nom] = d; lecture = ""; rendre(); });
    }
    return t.maj === maj ? undefined : t[nom] || undefined;   // celles d'avant en attendant
  }
  function ouvrir(m) {   // appelé quand l'utilisateur est connecté
    if (D.suivi) return;
    D.m = m; const recu = new Set();
    D.suivi = m.suivreMedia("manga", (quoi, v) => {
      if (quoi === "erreur") return toast("Mangas : " + v);
      if (quoi === "liste") D.liste = (v && v.titres) || [];
      if (quoi === "robot") { D.robot = v; catalogue(); }
      if (quoi === "etat") D.etat = (v && v.series) || {};
      recu.add(quoi);
      if (recu.size === 3) { D.pret = true; cacher(); }
      rendre();
    });
  }
  function fermer() { if (D.suivi) D.suivi(); Gouts.oublier("manga"); Object.assign(D, { suivi: null, liste: [], robot: null, etat: {}, cat: [], catMaj: 0, index: null, index18: null, noms: null, noms18: null, indexMaj: {}, directs: {}, tags: {}, pret: false }); for (const c of [CACHE, "pioche.mangaTags", "pioche.manga18Tags"]) Coffre.effacer(c); rendre(); }
  function init() {
    Coffre.lire(CACHE).then(c => { if (c && !D.suivi) { Object.assign(D, c, { pret: true }); rendre(); } });
    document.addEventListener("click", e => { const b = e.target.closest("[data-mact], a[href]"); if (b && b.dataset.mact) action(b); });   // un lien dans une carte ouvre seulement le lien
    document.addEventListener("change", e => {
      if (e.target.id === "masquerG" && e.target.value) return masquer([...masques(), e.target.value]);
      if (e.target.dataset.mchg !== "ch") return;
      const id = e.target.closest("[data-mid]").dataset.mid, x = D.parId.get(id), v = e.target.value.trim(); if (!x) return;
      lireChapitre(x, v === "" ? NaN : +v); if ($("#ficheDlg").open) fiche(id);
    });
    $("#chapLien").addEventListener("input", e => e.target.setCustomValidity(lireLien(e.target.value) == null ? "Colle une adresse de page, par exemple https://site.com/chapitre-12" : ""));
    $("#chapDlg form").addEventListener("submit", e => { e.preventDefault(); repondre((demande && demande.plus ? parseFloat : parseInt)($("#chapNb").value) || 0); });
    $("#chapOter").addEventListener("click", () => { const d = demande; demande = null; $("#chapDlg").close(); if (d) d.oter(); });
    $("#chapJour").addEventListener("click", () => repondre(demande ? demande.max : 0));
    $("#chapNon").addEventListener("click", () => $("#chapDlg").close());
    $("#rechTxt").addEventListener("input", e => { if ($("#rechDlg").dataset.m === "mangas") chercher(e.target.value); });
    rendre();
  }
  return { init, ouvrir, fermer, rendre, ouvrirRecherche, fusion, retard, aRattraper, selection, adulte, depuisMB, masque, passe, score, pour, etiquettes, trouver, demanderNombre, lireFav, mettreFav, oterFav, lireLien, mettreLien, lienPour, lienFav, retirerLien, D };
})();
if (typeof module !== "undefined") module.exports = Mangas;
