// Calcul des scores : reprise fidèle des formules de l'onglet "Video games".
// Utilisable dans le navigateur (window.Scoring) et dans Node (module.exports).
(function (root) {
  const SEUIL_AVIS = 20; // cellule AW2 du sheet

  // Tags : minuscules, séparés par des virgules (comme le sheet)
  function normTags(tags) {
    if (!tags) return [];
    if (typeof tags === "string") tags = tags.split(",");
    return tags.map(t => String(t).trim().toLowerCase()).filter(Boolean);
  }

  // Note SteamDB à partir des avis Steam (formule publique de SteamDB)
  function steamdbRating(positive, negative) {
    const total = positive + negative;
    if (!total) return null;
    const avg = positive / total;
    return 100 * (avg - (avg - 0.5) * Math.pow(2, -Math.log10(total + 1)));
  }

  // Poids de chaque tag d'après tes jeux notés (colonnes BB/BC)
  // poids(tag) = somme sur les jeux notés de (note - moyenne) / rang du tag dans le jeu
  function tagWeights(played) {
    const notes = played.filter(p => typeof p.note === "number");
    if (!notes.length) return {};
    const moy = notes.reduce((s, p) => s + p.note, 0) / notes.length;
    const w = {};
    for (const p of notes) {
      const ecart = p.note - moy;
      normTags(p.tags).forEach((t, i) => {
        if (!(t in w)) w[t] = 0;
        if (normTags(p.tags).indexOf(t) === i) w[t] += ecart / (i + 1);
      });
    }
    return w;
  }

  // Année / mois de référence (AQ1 et AW1) : le plus récent de la base
  function reference(games) {
    let y = 0;
    for (const g of games) if (g.year && g.year > y) y = g.year;
    let m = 0;
    for (const g of games) if (g.year === y && g.month && g.month > m) m = g.month;
    return { year: y, month: m };
  }

  function score(g, weights, ref) {
    const mc = g.metacritic || null, oc = g.opencritic || null;
    const sd = g.steamdb || 0, sdN = g.steamdbN || 0;
    // Critique : Metacritic (+ OpenCritic) ; à défaut, la note SteamDB compte pour 1 critique
    const AE = mc ? (mc.critic || 0) : sd, AF = mc ? (mc.criticN || 0) : 1;
    const AG = mc ? (mc.user || 0) : 0, AH = mc ? (mc.userN || 0) : 0;
    const AI = oc ? (oc.critic || 0) : 0, AJ = oc ? (oc.criticN || 0) : 0;
    const AK = sd, AL = sdN;
    const W = SEUIL_AVIS;

    const critique = (AF + AJ) ? ((AE * AF + AI * AJ) / (AF + AJ)) / 20 : 0;     // AO
    const ratio = (AF + AJ) ? (AH + AL) / (AF + AJ) : 0;                           // AV
    const publicN = AH + AL;
    const pub = publicN ? (((AG / 2) * AH + (AK / 20) * AL) / publicN) : 0;
    let total;                                                                     // AP
    if (ratio === 0) total = critique;
    else if (ratio <= W) total = critique * ((W - ratio) / (2 * W) + 0.5) + pub * ratio / (2 * W);
    else if (ratio <= 2 * W) total = critique * (((2 * W - ratio) / W) * 0.3 + 0.2) + pub * (((ratio - W) / W) * 0.3 + 0.5);
    else total = critique * 0.2 + pub * 0.8;

    // Bonus / malus d'âge (AQ)
    const mois = ((g.year || 0) - ref.year + 4) * 12 + (12 - (ref.month - (g.month || 0)));
    const annee = total + (mois < 0 ? 0.02 : 0.04) / 12 * mois;

    // Score tags (AR)
    let tag = 0;
    const seen = new Set();
    normTags(g.tags).forEach((t, i) => {
      if (seen.has(t)) return;
      seen.add(t);
      if (weights[t]) tag += weights[t] / (i + 1);
    });

    const perso = annee + tag / 5;                                                 // AS
    let final = perso;                                                             // AT (durée HLTB)
    const h = g.hltb || 0;
    if (h > 0) final = h <= 5 ? perso + ((5 - h) / 0.5) * 0.02 : perso - (h / 5) * 0.02;

    const pop0 = 5 * (AF + AJ) + AH + AL;                                          // AW
    const popularite = AL === 0 ? pop0 * 70 : pop0;                               // AU

    return { critique, total, annee, tag, perso, final, popularite };
  }

  // Très connu > 20000, Assez connu 8000-20000, Peu connu <= 8000 (colonnes A, F, K)
  function notoriete(pop) {
    if (pop > 20000) return "tres";
    if (pop > 8000) return "assez";
    return "peu";
  }

  const api = { normTags, steamdbRating, tagWeights, reference, score, notoriete };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Scoring = api;
})(typeof window !== "undefined" ? window : globalThis);
