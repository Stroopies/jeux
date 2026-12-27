// Modifications pas encore reçues par le nuage (séries, films, animés, mangas, livres, jeux en développement). Firestore ne les garde qu'en
// mémoire : fermer l'appli hors ligne les perdait. Elles restent ici jusqu'à la confirmation, puis repartent toutes seules. Privé, sur l'appareil.
// {média: {id: {v: fiche ou null (effacée), maj}}} ; pour une même œuvre, la modification la plus récente gagne (champ `maj`), comme pour les jeux.
globalThis.Attente = (() => {
  const CLE = "pioche.attente", lire = () => { try { return JSON.parse(localStorage.getItem(CLE)) || {}; } catch { return {}; } };
  const ecrire = o => { try { Object.keys(o).length ? localStorage.setItem(CLE, JSON.stringify(o)) : localStorage.removeItem(CLE); } catch {} };
  return {
    mettre(media, lot) { const o = lire(), m = o[media] || (o[media] = {}); for (const [id, v] of Object.entries(lot)) m[id] = { v: v || null, maj: (v && v.maj) || Date.now() }; ecrire(o); },
    // le nuage a confirmé ce lot : on l'oublie, sauf si l'œuvre a encore changé depuis
    confirmer(media, lot) { const o = lire(), m = o[media]; if (!m) return; for (const [id, v] of Object.entries(lot)) if (m[id] && JSON.stringify(m[id].v) === JSON.stringify(v || null)) delete m[id]; if (!Object.keys(m).length) delete o[media]; ecrire(o); },
    // état du nuage + ce qui attend ; ce qu'un autre appareil a modifié plus tard gagne et sort de l'attente
    fusion(media, series) { const o = lire(), m = o[media], s = { ...(series || {}) }; if (!m) return s; for (const [id, { v, maj }] of Object.entries(m)) { if (s[id] && (s[id].maj || 0) > maj) { delete m[id]; continue; } if (v) s[id] = v; else delete s[id]; } if (!Object.keys(m).length) delete o[media]; ecrire(o); return s; },
    lot(media) { return Object.fromEntries(Object.entries(lire()[media] || {}).map(([id, x]) => [id, x.v])); },
  };
})();
