/* Dig — écran « Mes goûts » des séries, films, animés (un seul écran, ils partagent leur profil) et des mangas (normal et 18+ à part).
   Les étiquettes des robots (Wikipédia, Wikidata, MyAnimeList, MangaBaka) sont trop brutes (« american 4dx », « hbo ») : VOCABULAIRE les regroupe en
   thèmes français, rangés par famille ; ce qui n'y est pas n'est pas montré. Sert à comprendre : n'entre jamais dans le calcul des notes prévues.
   Goût d'un thème = somme des écarts à sa moyenne DU MÉDIA / (nombre de titres + 4), comme Scoring.goutsParTag. */
const MesGouts = (() => {
  const FAMILLES = { genre: ["🎭", "Genres"], ambiance: ["🌗", "Ambiance et récit"], univers: ["🌍", "Univers"], theme: ["💡", "Thèmes"], perso: ["👤", "Personnages"], forme: ["🎞", "Forme et origine"], auteur: ["✍", "Créateurs"] };
  const V = {   // testé sur « étiquette|étiquette|… » en minuscules
    genre: { Action: /(?<!live )\baction\b/, Aventure: /\badventure\b/, Comédie: /\b(comedy|sitcoms?)\b/, Drame: /\bdrama\b/, Fantasy: /\bfantasy\b/, "Science-fiction": /science fiction|sci-fi|space opera/, Policier: /\bcrime\b|detective|police|gangster/, Mystère: /\bmystery\b/, Thriller: /thriller|\bsuspense\b/, Horreur: /\bhorror\b/, Romance: /\bromance\b|romantic|love triangle/, Western: /\bwesterns?\b(?! europe)/, Historique: /\bhistorical\b/, "Guerre et armée": /\bwar\b|\bmilitary\b/, "Super-pouvoirs": /superhero|super ?powers?\b|henshin/, Musique: /\bmusicals?\b|\bmusic\b/, "Tranche de vie": /slice of life/, Sport: /\bsports?\b/, "Combats et sabres": /martial arts|swordplay|\bswords\b/, Espionnage: /\bspy\b|\bspies\b|espionage/ },
    ambiance: { "Humour noir": /(black|dark) comedy/, "Satire et parodie": /satir|parody|metafiction|(^|\|)meta(\||$)/, Épique: /\bepic\b/, "Sombre et violent": /dark fantasy|\bgore\b|(^|\|)violence|noir\b/, Tragique: /traged|tragic/, Psychologique: /psychological|existential|philosophy/, "Étrange et surréaliste": /surreal|magical realism|absurd/, "Récit éclaté": /nonlinear|flashback|time skip/ },
    univers: { "Monde médiéval": /high fantasy|epic fantasy|middle ages|royalty|kingdom|middle-earth/, Magie: /\bmagic\b|witch|wizard|exorcism|\bcurses?\b/, "École et études": /\bschools?\b|academy|college|universit(y|ies)/, Espace: /\bspace\b|spacecraft|planet/, "Futur sombre": /dystopia|post-apocalyptic|totalitarian/, "Cyberpunk et steampunk": /cyberpunk|steampunk|cyborg/, "Autre monde (isekai)": /isekai|another world|reincarnat/, "Grande ville": /new york|los angeles|london|paris\b|chicago|tokyo|(^|\|)urban/, Japon: /set in japan|(^|\|)japan(\||$)/, "Grands espaces": /desert|forest|\bislands?\b|\bsea\b|countryside|rural|montana|texas/, "Années 1940 à 1990": /set in (the )?19[4-9]\d/, "Monde du travail": /workplace|(^|\|)(working|office)/, "Jeux, donjons et niveaux": /level system|game elements|dungeon|(^|\|)video games|game world/ },
    theme: { Vengeance: /revenge/, Amitié: /friendship|\bbuddy\b|found family|bromance/, "Liens familiaux": /(about|dysfunctional) (dysfunctional )?famil|famil(y|ies) life|father|mother|\bbrothers\b|\btwins\b|parent/, Grandir: /coming[- ]of[- ]age|character growth/, "Crime organisé": /organized crime|mafia|drug|cartel|\bgangs?\b/, Survie: /survival|battle royale|death game|hunger games/, "Pouvoir et rébellion": /rebellion|politic|coups?\b|conspirac|oppression|regicide/, "Deuil et mort": /\bgrief\b|\bdeath\b|\bdead (family|parents)|ghost/, "Justice et prison": /\blegal\b|prison|justice/, "Identité secrète": /secret identity|shapeshifting|undercover|misunderstanding/, "Voyage dans le temps": /time[- ]travel|temporal|time (rewind|loop)/, "Mondes parallèles": /parallel universe|alternate (history|universe)/, "Montée en puissance": /weak to strong|(^|\|)training|special ability|ranked by strength/, "Robots et IA": /robot|artificial intelligence|mecha\b|android/, "Santé mentale": /mental health|trauma|dissociative/, "Dieux et mythes": /religion|mytholog|(^|\|)gods?(\||$)/, Braquage: /\bheist\b/, Harem: /\bharem\b/ },
    perso: { "Anti-héros et méchants": /anti-?hero|villain|assassin|serial killer/, Héroïne: /female (lead|protagonist)|princess/, "Héros surpuissant": /strong from the start|strong male lead|overpowered/, "Conte et enfance": /children's|fairy ?tale/, Animaux: /animals?\b|\bdogs?\b|\bcats?\b|\bfish\b|\bbirds?\b/, "Monstres et démons": /monster|demon|vampire|kaiju|zombie|shinigami|yōkai|\byokai/, "Dragons et créatures": /dragon|legendary creature|magical creature|\belves\b/, "Troupe de personnages": /ensemble cast|teamwork/, "Stratèges et malins": /\bsmart\b|strategic|strategy/ },
    forme: { "Animation 3D": /computer-animated|3d animated/, "Tiré d'un livre": /based on [^|]*(novel|book)/, "Tiré d'un manga": /based on (a )?manga/, "Tiré d'un jeu vidéo": /based on video games/, "Histoire vraie": /biograph|actual events|non-fiction/, "Suite ou saga": /\bsequel|prequel|film series|franchise|\bsaga\b/ },
  };
  const LISTE = Object.entries(V).flatMap(([f, o]) => Object.entries(o).map(([nom, re]) => ({ nom, f, re }))), FAM = new Map(LISTE.map(v => [v.nom, v.f])), memo = new WeakMap();
  // Thèmes d'une fiche ; « @ » devant les créateurs
  function themes(k) {
    if (memo.has(k)) return memo.get(k);
    const th = [...(k.th || []), ...(k.g || [])], t = th.filter(x => x[0] !== "@").join("|").toLowerCase();
    const out = [...LISTE.filter(v => v.re.test(t)).map(v => v.nom), ...new Set(th.filter(x => x[0] === "@"))];
    memo.set(k, out); return out;
  }
  // sources = [{ media, xs }]
  function calculer(sources) {
    const out = new Map(); let nb = 0;
    for (const { media, xs } of sources) {
      const l = xs.filter(x => (x.s === "fini" || x.lu) && x.n != null && x.k), m = l.reduce((s, x) => s + x.n, 0) / (l.length || 1); nb += l.length;
      for (const x of l) for (const t of themes(x.k)) { const o = out.get(t) || out.set(t, { tag: t.replace("@", ""), cle: t, f: t[0] === "@" ? "auteur" : FAM.get(t), jeux: [], envies: [], somme: 0 }).get(t); o.jeux.push({ title: x.titre, note: x.n, media }); o.somme += x.n - m; }
    }
    const l = [...out.values()].filter(o => o.jeux.length >= (o.f === "auteur" ? 2 : 3));
    for (const o of l) { o.gout = o.somme / (o.jeux.length + 4); o.moyenne = o.jeux.reduce((s, j) => s + j.note, 0) / o.jeux.length; }
    return { nb, l: l.sort((a, b) => b.gout - a.gout || b.jeux.length - a.jeux.length) };
  }

  // ---------- mangas : toutes les étiquettes de MangaBaka, telles quelles, rangées dans ses propres familles ----------
  // Une étiquette qui définit l'œuvre compte 1, une récurrente 0,6, un simple détail 0,3. « Dévoile l'intrigue » : cachée tant que le titre n'est pas fini.
  const TAGS = { Themes: ["💡", "Thèmes"], "Narrative Tropes": ["📖", "Récit"], Tone: ["🌗", "Ton"], Settings: ["🌍", "Univers"], "World Building": ["✨", "Magie et règles du monde"], Locations: ["📍", "Lieux"], "Time Period": ["⏳", "Époque"], "Character Types": ["👤", "Héros et personnages"], "Character Archetype": ["🎭", "Archétypes"], "Character Traits": ["👁", "Traits et apparence"], Relationship: ["🤝", "Relations"], Occupations: ["💼", "Métiers et rôles"], "Species & Creatures": ["🐉", "Espèces et créatures"], Activities: ["⚔", "Activités"], Objects: ["🗡", "Objets"], "Audience Demographics": ["👥", "Public visé"], "Derivative Work": ["🔗", "Adaptations"], "Work Info": ["🎞", "Format et origine"] };
  const SEXE = "Sexual Content", ECARTES = /child|minor|\bloli|shota|underage|teen|school|\bbaby/i, POIDS = [1, 0.6, 0.3];
  function calculerTags(xs, t, min = 3) {
    const l = xs.filter(x => (x.s === "fini" || x.lu) && x.n != null && t.t[x.id]), m = l.reduce((s, x) => s + x.n, 0) / (l.length || 1), out = new Map();
    for (const x of l) for (const c of t.t[x.id]) {
      const i = c >> 3, p = POIDS[(c >> 1) & 3]; if (c & 1 && x.s !== "fini") continue;
      const f = t.familles[t.f[i]] || "Autres"; if (f === SEXE && ECARTES.test(t.noms[i])) continue;
      const o = out.get(i) || out.set(i, { tag: t.noms[i], cle: "#" + t.noms[i], i, f, jeux: [], envies: [], somme: 0, poids: 0 }).get(i);
      o.jeux.push({ title: x.titre, note: x.n }); o.somme += p * (x.n - m); o.poids += p;
    }
    const r = [...out.values()].filter(o => o.jeux.length >= min);
    for (const o of r) { o.gout = o.somme / (o.poids + 4); o.moyenne = o.jeux.reduce((s, j) => s + j.note, 0) / o.jeux.length; }
    return { nb: l.length, l: r.sort((a, b) => b.gout - a.gout || b.jeux.length - a.jeux.length) };
  }

  // ---------- affichage ----------
  const E = { filtre: "", ouvert: {}, tout: {}, brut: false, q: "", sexe: false };   // brut : toutes les étiquettes de MangaBaka   // thème ouvert et famille dépliée, par écran
  const MEDIAS = () => ({ serie: { nom: "Séries", xs: Series.D.xs, attr: id => `data-sact="fiche" data-sid="${esc(id)}"` }, film: { nom: "Films", xs: Films.D.xs, attr: id => `data-fact="fiche" data-fid="${esc(id)}"` }, anime: { nom: "Animés", xs: Animes.D.xs, attr: id => `data-nact="fiche" data-nid="${esc(id)}"` } });
  const manga = id => `data-mact="fiche" data-mid="${esc(id)}"`;
  const livre = id => `data-lact="fiche" data-lid="${esc(id)}"`;
  function sources(p) {
    if (p === "livre" || p === "bd") return [{ media: p, nom: p === "bd" ? "BD" : "Livres", attr: livre, xs: Livres.D.tous.filter(x => Livres.estBD(x) === (p === "bd")) }];
    if (p === "ecran") return Object.entries(MEDIAS()).filter(([m]) => !E.filtre || m === E.filtre).map(([media, o]) => ({ media, ...o }));
    return [{ media: p, nom: "Mangas", attr: manga, xs: (Mangas.D.tous || []).filter(x => Mangas.adulte(x) === (p === "manga18")) }];
  }
  const nbT = o => `${o.jeux.length} titre${o.jeux.length > 1 ? "s" : ""}, moy. ${fmt(o.moyenne, 1)}`;
  const visible = (x, media) => media === "serie" || media === "anime" ? !Series.outils.masquee(x.k) && !(media === "anime" && Animes.D.enfants.has(x.id)) : media === "film" ? !Series.outils.masquee(x.k) : media === "livre" || media === "bd" ? !Livres.masque(x.k) : !Mangas.masque(x.k);
  function detail(o, src, a = x => themes(x.k).includes(o.cle)) {
    const idees = src.flatMap(s => s.xs.filter(x => !x.s && x.k && x.k.c && visible(x, s.media) && !(x.k.d > new Date().toISOString().slice(0, 10)) && a(x)).map(x => ({ x, s, v: x.pv ? x.pv.prevu : x.k.c }))).sort((a, b) => b.v - a.v).slice(0, 6);
    return `<p>${[...o.jeux].sort((a, b) => b.note - a.note).slice(0, 40).map(j => `<span class="puce">${esc(j.title)} <b>${fmt(j.note)}</b></span>`).join("")}${o.jeux.length > 40 ? ` <span class="muted">et ${o.jeux.length - 40} autres</span>` : ""}</p>
      ${idees.length ? `<p class="sub">À découvrir dans ce thème, par note prévue :</p><p>${idees.map(({ x, s, v }) => `<button class="puce idee" ${s.attr(x.id)}>${esc(x.titre)} <b class="noto">${fmt(v, 1)}</b></button>`).join("")}</p>` : ""}`;
  }
  const ligne = (o, max) => `<li><button class="gLigne" data-gm="${esc(o.cle)}"><span class="gTag">${esc(o.tag)}</span><span class="gBarre"><i class="${o.gout < 0 ? "moins" : "plus"}" style="width:${Math.round(50 * Math.abs(o.gout) / max)}%"></i></span><b class="gVal ${o.gout < 0 ? "moins" : "plus"}">${signe1(o.gout)}</b><span class="gNb">${nbT(o)}</span></button></li>`;
  const vues = p => !/^manga/.test(p) ? "" : `<div class="chips periode"><span class="sub">Vue :</span>${[["", "Résumé"], ["1", "Toutes les étiquettes"]].map(([v, t]) => `<button class="chip${E.brut === !!v ? " on" : ""}" data-gmv="${v}">${t}</button>`).join("")}</div>`;
  const bande = (titre, li, max) => li.length ? `<div class="portrait"><h3>${titre}</h3><div class="tuiles">${li.map(({ f, o }) => `<button class="tuile" data-gm="${esc(o.cle)}" data-saut="1" style="--t:${teinte(o.gout, max)}"><small>${f.icone} ${f.nom}</small><b>${esc(o.tag)}</b><span>${signe1(o.gout)}</span></button>`).join("")}</div></div>` : "";
  const pic = (fam, s) => fam.map(f => { const c = f.l.filter(o => o.jeux.length >= 5); return { f, o: s > 0 ? c[0] : c[c.length - 1] }; }).filter(o => o.o && o.o.gout * s >= 0.1);   // 5 titres au moins
  const panneau = (o, src, a) => `<div class="gDetail"><h4>${esc(o.tag)} <span class="hint">${signe1(o.gout)} · ${nbT(o)}</span></h4>${detail(o, src, a)}</div>`;
  function blocs(p, fam, max, src, a = () => undefined, nPlus = 5, nMoins = 3) {
    const on = E.ouvert[p], puce = o => `<button class="gPuce${on === o.cle ? " on" : ""}" data-gm="${esc(o.cle)}"><i style="background:${teinte(o.gout, max)}"></i>${esc(o.tag)} <b>${signe1(o.gout)}</b></button>`;
    return `<div class="familles">${fam.map(f => {
      const plus = f.l.filter(o => o.gout >= 0.05).slice(0, nPlus), moins = f.l.filter(o => o.gout <= -0.05).slice(-nMoins).reverse(), ouvert = f.l.find(o => o.cle === on), tout = E.tout[p] === f.cle;
      return `<section class="famille" data-fam="${esc(f.cle)}"><h3>${f.icone} ${f.nom} <span class="hint">${f.l.length}</span></h3>${essaim(f.l.map(o => ({ ...o, tag: o.cle, nom: o.tag })), max, nbT, on)}
          <div class="axeG"><span>moins aimé</span><span class="lu"></span><span>préféré</span></div>
          ${plus.length ? `<div class="gPuces">${plus.map(puce).join("")}</div>` : ""}${moins.length ? `<div class="gPuces">${moins.map(puce).join("")}</div>` : ""}
          ${ouvert ? panneau(ouvert, src, a(ouvert)) : ""}
          ${f.l.length > plus.length + moins.length ? `<button class="lien" data-gmt="${esc(f.cle)}">${tout ? "Réduire" : `Voir les ${f.l.length}`}</button>` : ""}${tout ? `<ul class="gouts">${f.l.map(o => ligne(o, max)).join("")}</ul>` : ""}</section>`; }).join("")}</div>`;
  }
  // Une étiquette de détail ou qui dévoile l'intrigue ne sert pas à proposer un titre
  const possede = t => o => x => (t.t[x.id] || []).some(c => c >> 3 === o.i && !(c & 1) && ((c >> 1) & 3) < 2);
  function resultats(p, src, t) {
    const q = E.q.trim().toLowerCase(), { l } = calculerTags(src[0].xs, t, 1), r = l.filter(o => (E.sexe || o.f !== SEXE) && o.tag.toLowerCase().includes(q)), max = Math.max(0.5, ...l.map(o => Math.abs(o.gout))), on = r.find(o => o.cle === E.ouvert[p]);
    return `<p class="meta">${r.length} étiquette${r.length > 1 ? "s" : ""}</p>${on ? panneau(on, src, possede(t)(on)) : ""}<ul class="gouts">${r.slice(0, 80).map(o => ligne(o, max)).join("")}</ul>`;
  }
  function corpsBrut(p, src, t) {
    if (E.q.trim()) return resultats(p, src, t);
    const { l } = calculerTags(src[0].xs, t), max = Math.max(0.5, ...l.map(o => Math.abs(o.gout))), autres = [...new Set(l.map(o => o.f))].filter(f => f !== SEXE && !TAGS[f]);
    const fam = [...Object.entries(TAGS), ...autres.map(f => [f, ["🏷", esc(f)]])].map(([cle, [icone, nom]]) => ({ cle, icone, nom, l: l.filter(o => o.f === cle) })).filter(f => f.l.length), sexe = l.filter(o => o.f === SEXE);
    const tri = s => pic(fam, s).sort((a, b) => s * (b.o.gout - a.o.gout)).slice(0, 8);
    return bande("Ce qui ressort le plus", tri(1), max) + bande("Ce qui te plaît le moins", tri(-1), max) + blocs(p, E.sexe && sexe.length ? [...fam, { cle: SEXE, icone: "🔞", nom: "Contenu sexuel", l: sexe }] : fam, max, src, possede(t), 8, 5) +
      (sexe.length ? `<p><button class="lien" data-gms="1">${E.sexe ? "Masquer" : "Afficher"} les ${sexe.length} étiquettes de contenu sexuel</button></p>` : "");
  }
  function htmlBrut(p) {
    const src = sources(p), t = Mangas.etiquettes(p);
    const tete = c => `<div class="goutsM" data-profil="${p}">${vues(p)}${c}</div>`;
    if (!t) return tete(`<p class="empty">${t === undefined ? "Chargement des étiquettes…" : "Étiquettes indisponibles pour l'instant : le robot des mangas doit repasser."}</p>`);
    const { nb, l } = calculerTags(src[0].xs, t, 1); if (!l.length) return tete(`<p class="empty">Note d'abord quelques titres pour voir tes goûts.</p>`);
    return tete(`<p class="meta">${ent(l.length)} étiquettes MangaBaka (en anglais) · d'après ${nb} titres notés. Les familles montrent celles présentes sur 3 titres au moins ; la recherche les montre toutes.<br>Une étiquette qui n'est qu'un détail du titre compte moins.</p>
      <input class="gCherche" type="search" placeholder="Chercher une étiquette…" value="${esc(E.q)}" aria-label="Chercher une étiquette"><div class="gCorps">${corpsBrut(p, src, t)}</div>`);
  }
  const ent = n => n.toLocaleString("fr-FR");
  function html(p) {
    if (E.brut && /^manga/.test(p)) return htmlBrut(p);
    const src = sources(p), { nb, l } = calculer(src), max = Math.max(0.5, ...l.map(o => Math.abs(o.gout)));
    const chips = p === "ecran" ? `<div class="chips periode"><span class="sub">D'après :</span>${[["", "Tout"], ...Object.entries(MEDIAS()).map(([m, o]) => [m, o.nom])].map(([v, t]) => `<button class="chip${E.filtre === v ? " on" : ""}" data-gmf="${v}">${t}</button>`).join("")}</div>` : vues(p);
    const quoi = p === "ecran" ? (E.filtre ? MEDIAS()[E.filtre].nom.toLowerCase() : "séries, films et animés") : p === "manga18" ? "mangas et webtoons 18+" : p === "bd" ? "BD" : p === "livre" ? "livres" : "mangas et webtoons";
    if (!l.length) return `<div class="goutsM" data-profil="${p}">${chips}<p class="empty">Note d'abord quelques titres pour voir tes goûts.</p></div>`;
    const fam = Object.entries(FAMILLES).map(([cle, [icone, nom]]) => ({ cle, icone, nom, l: l.filter(o => o.f === cle) })).filter(f => f.l.length), tuiles = fam.filter(f => !["forme", "auteur"].includes(f.cle));
    return `<div class="goutsM" data-profil="${p}">${chips}<p class="meta">${l.length} thèmes · d'après ${nb} ${quoi} notés.${p === "ecran" ? " Ces trois onglets partagent les mêmes goûts." : ""}<br>+1 = tu notes ces titres environ un point au-dessus de ta moyenne. Un thème vu sur peu de titres reste près de 0. Touche un thème pour voir les titres.</p>
      ${bande("Ton titre idéal", pic(tuiles, 1), max)}${bande("Ce qui te plaît le moins", pic(tuiles, -1), max)}${blocs(p, fam, max, src)}</div>`;
  }
  function init() {
    document.addEventListener("click", e => {
      const z = e.target.closest(".goutsM"); if (!z) return;
      const p = z.dataset.profil, t = e.target.closest("[data-gm],[data-gtag]"), f = e.target.closest("[data-gmf]"), tt = e.target.closest("[data-gmt]"), v = e.target.closest("[data-gmv]"), sx = e.target.closest("[data-gms]"); if (!t && !f && !tt && !v && !sx) return;
      if (f) E.filtre = f.dataset.gmf; else if (v) E.brut = !!v.dataset.gmv; else if (sx) E.sexe = !E.sexe; else if (tt) E.tout[p] = E.tout[p] === tt.dataset.gmt ? "" : tt.dataset.gmt;
      else { const v = t.dataset.gm || t.dataset.gtag; E.ouvert[p] = E.ouvert[p] === v ? "" : v; }
      const saut = t && t.dataset.saut && E.ouvert[p];
      document.querySelectorAll(`.goutsM[data-profil="${p}"]`).forEach(x => { x.outerHTML = html(p); });
      if (saut) { const d = [...document.querySelectorAll(".goutsM .gDetail")].find(x => x.offsetParent); if (d) (d.closest(".famille") || d).scrollIntoView({ block: "center", behavior: "smooth" }); }
    });
    document.addEventListener("input", e => { if (!e.target.classList.contains("gCherche")) return; const z = e.target.closest(".goutsM"), p = z.dataset.profil, t = Mangas.etiquettes(p); E.q = e.target.value; if (t) z.querySelector(".gCorps").innerHTML = corpsBrut(p, sources(p), t); });
    document.addEventListener("pointerover", e => { const c = e.target.closest && e.target.closest(".goutsM circle"), s = e.target.closest && e.target.closest(".goutsM .famille"); if (s) s.querySelector(".lu").textContent = c ? c.dataset.lu : ""; });
  }
  return { init, html, themes, calculer, calculerTags };
})();
if (typeof module !== "undefined") module.exports = MesGouts;
