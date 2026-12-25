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

  // ---------- affichage ----------
  const E = { filtre: "", ouvert: {}, tout: {} };   // thème ouvert et famille dépliée, par écran
  const MEDIAS = () => ({ serie: { nom: "Séries", xs: Series.D.xs, attr: id => `data-sact="fiche" data-sid="${esc(id)}"` }, film: { nom: "Films", xs: Films.D.xs, attr: id => `data-fact="fiche" data-fid="${esc(id)}"` }, anime: { nom: "Animés", xs: Animes.D.xs, attr: id => `data-nact="fiche" data-nid="${esc(id)}"` } });
  const manga = id => `data-mact="fiche" data-mid="${esc(id)}"`;
  function sources(p) {
    if (p === "ecran") return Object.entries(MEDIAS()).filter(([m]) => !E.filtre || m === E.filtre).map(([media, o]) => ({ media, ...o }));
    return [{ media: p, nom: "Mangas", attr: manga, xs: (Mangas.D.tous || []).filter(x => Mangas.adulte(x) === (p === "manga18")) }];
  }
  const nbT = o => `${o.jeux.length} titre${o.jeux.length > 1 ? "s" : ""}, moy. ${fmt(o.moyenne, 1)}`;
  const visible = (x, media) => media === "serie" || media === "anime" ? !Series.outils.masquee(x.k) && !(media === "anime" && Animes.D.enfants.has(x.id)) : media === "film" ? !Series.outils.masquee(x.k) : !Mangas.masque(x.k);
  function detail(o, src) {
    const idees = src.flatMap(s => s.xs.filter(x => !x.s && x.k && x.k.c && visible(x, s.media) && !(x.k.d > new Date().toISOString().slice(0, 10)) && themes(x.k).includes(o.cle)).map(x => ({ x, s, v: x.pv ? x.pv.prevu : x.k.c }))).sort((a, b) => b.v - a.v).slice(0, 6);
    return `<p>${[...o.jeux].sort((a, b) => b.note - a.note).slice(0, 40).map(j => `<span class="puce">${esc(j.title)} <b>${fmt(j.note)}</b></span>`).join("")}${o.jeux.length > 40 ? ` <span class="muted">et ${o.jeux.length - 40} autres</span>` : ""}</p>
      ${idees.length ? `<p class="sub">À découvrir dans ce thème, par note prévue :</p><p>${idees.map(({ x, s, v }) => `<button class="puce idee" ${s.attr(x.id)}>${esc(x.titre)} <b class="noto">${fmt(v, 1)}</b></button>`).join("")}</p>` : ""}`;
  }
  const ligne = (o, max) => `<li><button class="gLigne" data-gm="${esc(o.cle)}"><span class="gTag">${esc(o.tag)}</span><span class="gBarre"><i class="${o.gout < 0 ? "moins" : "plus"}" style="width:${Math.round(50 * Math.abs(o.gout) / max)}%"></i></span><b class="gVal ${o.gout < 0 ? "moins" : "plus"}">${signe1(o.gout)}</b><span class="gNb">${nbT(o)}</span></button></li>`;
  function html(p) {
    const src = sources(p), { nb, l } = calculer(src), max = Math.max(0.5, ...l.map(o => Math.abs(o.gout))), on = E.ouvert[p];
    const chips = p === "ecran" ? `<div class="chips periode"><span class="sub">D'après :</span>${[["", "Tout"], ...Object.entries(MEDIAS()).map(([m, o]) => [m, o.nom])].map(([v, t]) => `<button class="chip${E.filtre === v ? " on" : ""}" data-gmf="${v}">${t}</button>`).join("")}</div>` : "";
    const quoi = p === "ecran" ? (E.filtre ? MEDIAS()[E.filtre].nom.toLowerCase() : "séries, films et animés") : p === "manga18" ? "mangas et webtoons 18+" : "mangas et webtoons";
    if (!l.length) return `<div class="goutsM" data-profil="${p}">${chips}<p class="empty">Note d'abord quelques titres pour voir tes goûts.</p></div>`;
    const fam = Object.entries(FAMILLES).map(([cle, [icone, nom]]) => ({ cle, icone, nom, l: l.filter(o => o.f === cle) })).filter(f => f.l.length);
    const pic = s => fam.filter(f => !["forme", "auteur"].includes(f.cle)).map(f => { const c = f.l.filter(o => o.jeux.length >= 5); return { f, o: s > 0 ? c[0] : c[c.length - 1] }; }).filter(o => o.o && o.o.gout * s >= 0.1);   // 5 titres au moins
    const bande = (titre, li) => li.length ? `<div class="portrait"><h3>${titre}</h3><div class="tuiles">${li.map(({ f, o }) => `<button class="tuile" data-gm="${esc(o.cle)}" data-saut="1" style="--t:${teinte(o.gout, max)}"><small>${f.icone} ${f.nom}</small><b>${esc(o.tag)}</b><span>${signe1(o.gout)}</span></button>`).join("")}</div></div>` : "";
    const puce = o => `<button class="gPuce${on === o.cle ? " on" : ""}" data-gm="${esc(o.cle)}"><i style="background:${teinte(o.gout, max)}"></i>${esc(o.tag)} <b>${signe1(o.gout)}</b></button>`;
    return `<div class="goutsM" data-profil="${p}">${chips}<p class="meta">${l.length} thèmes · d'après ${nb} ${quoi} notés.${p === "ecran" ? " Ces trois onglets partagent les mêmes goûts." : ""}<br>+1 = tu notes ces titres environ un point au-dessus de ta moyenne. Un thème vu sur peu de titres reste près de 0. Touche un thème pour voir les titres.</p>
      ${bande("Ton titre idéal", pic(1))}${bande("Ce qui te plaît le moins", pic(-1))}<div class="familles">${fam.map(f => {
        const plus = f.l.filter(o => o.gout >= 0.05).slice(0, 5), moins = f.l.filter(o => o.gout <= -0.05).slice(-3).reverse(), ouvert = f.l.find(o => o.cle === on), tout = E.tout[p] === f.cle;
        return `<section class="famille" data-fam="${f.cle}"><h3>${f.icone} ${f.nom} <span class="hint">${f.l.length}</span></h3>${essaim(f.l.map(o => ({ ...o, tag: o.cle, nom: o.tag })), max, nbT, on)}
          <div class="axeG"><span>moins aimé</span><span class="lu"></span><span>préféré</span></div>
          ${plus.length ? `<div class="gPuces">${plus.map(puce).join("")}</div>` : ""}${moins.length ? `<div class="gPuces">${moins.map(puce).join("")}</div>` : ""}
          ${ouvert ? `<div class="gDetail"><h4>${esc(ouvert.tag)} <span class="hint">${signe1(ouvert.gout)} · ${nbT(ouvert)}</span></h4>${detail(ouvert, src)}</div>` : ""}
          ${f.l.length > plus.length + moins.length ? `<button class="lien" data-gmt="${f.cle}">${tout ? "Réduire" : `Voir les ${f.l.length}`}</button>` : ""}${tout ? `<ul class="gouts">${f.l.map(o => ligne(o, max)).join("")}</ul>` : ""}</section>`; }).join("")}</div></div>`;
  }
  function init() {
    document.addEventListener("click", e => {
      const z = e.target.closest(".goutsM"); if (!z) return;
      const p = z.dataset.profil, t = e.target.closest("[data-gm],[data-gtag]"), f = e.target.closest("[data-gmf]"), tt = e.target.closest("[data-gmt]"); if (!t && !f && !tt) return;
      if (f) E.filtre = f.dataset.gmf; else if (tt) E.tout[p] = E.tout[p] === tt.dataset.gmt ? "" : tt.dataset.gmt;
      else { const v = t.dataset.gm || t.dataset.gtag; E.ouvert[p] = E.ouvert[p] === v ? "" : v; }
      const saut = t && t.dataset.saut && E.ouvert[p];
      document.querySelectorAll(`.goutsM[data-profil="${p}"]`).forEach(x => { x.outerHTML = html(p); });
      if (saut) { const d = [...document.querySelectorAll(".goutsM .gDetail")].find(x => x.offsetParent); if (d) d.closest(".famille").scrollIntoView({ block: "center", behavior: "smooth" }); }
    });
    document.addEventListener("pointerover", e => { const c = e.target.closest && e.target.closest(".goutsM circle"), s = e.target.closest && e.target.closest(".goutsM .famille"); if (s) s.querySelector(".lu").textContent = c ? c.dataset.lu : ""; });
  }
  return { init, html, themes, calculer };
})();
if (typeof module !== "undefined") module.exports = MesGouts;
