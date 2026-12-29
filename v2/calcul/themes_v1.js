/* Copie exacte de gouts.js (v1), découpée par tests/copier_v1.py. Ne pas retoucher ici. */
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
export { FAMILLES, themes, calculer, calculerTags, TAGS, SEXE };
