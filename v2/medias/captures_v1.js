/* Copie exacte de captures.js (v1), découpée par tests/copier_v1.py. Ne pas retoucher ici. */
  const canon = xs => { const m = new Map(); for (const x of xs) for (const i of [x.id, x.cle]) if (i) m.set(i, x.j || x.id); return m; };
  const joue = x => x.e.s !== "non" && (x.e.s === "suivi" || x.n != null || !!x.e.aj);
  function parJeu(etat, xs) {
    const c = canon(xs), out = new Map();
    for (const [id, e] of Object.entries(etat)) { if (!e || !e.g) continue; const g = c.get(e.g) || e.g; if (!out.has(g)) out.set(g, []); out.get(g).push({ id, ...e }); }
    for (const l of out.values()) l.sort((a, b) => (a.o ?? 1e9) - (b.o ?? 1e9) || (a.d || 0) - (b.d || 0) || (a.id < b.id ? -1 : 1));   // `o` : ordre choisi par lui ; les nouvelles à la fin
    return out;
  }
  const trier = l => l.sort((a, b) => (b.n ?? -1) - (a.n ?? -1) || a.titre.localeCompare(b.titre, "fr"));
  const ajoutes = etat => Object.entries(etat).filter(([k, e]) => k.startsWith("jeu:") && e && e.jeu).map(([, e]) => e);
  const place = etat => Object.values(etat).filter(e => e && e.g).reduce((s, e) => s + (e.z || 1e5), 0);
export { canon, joue, parJeu, trier, ajoutes, place };
