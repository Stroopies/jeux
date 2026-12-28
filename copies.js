// Copies locales des captures (demande de Gaylor, 28/12/2026 : Firebase n'offre que 1 Go, ses appareils ont de la place).
// Sur chaque appareil : les captures en grand dans IndexedDB « pioche.copies ». En plus, sur PC et sur son Pixel, un vrai dossier choisi par lui (fichiers normaux), la sauvegarde de référence.
// Étape 1 : rien n'est jamais effacé de Firebase à cause d'une copie, et Dig n'efface jamais un fichier du dossier.
const Copies = (() => {
  const REG = "pioche.copies", E = { h: null, ids: new Set(), dossier: null, acces: "", fichiers: new Map(), etat: "", erreur: "", tour: false, encore: false, minuteur: 0 };
  let base = null;
  const ouvrir = () => new Promise((ok, non) => { const r = indexedDB.open("pioche.copies", 1); r.onupgradeneeded = () => { r.result.createObjectStore("img"); r.result.createObjectStore("reg"); }; r.onsuccess = () => ok(r.result); r.onerror = () => non(r.error); });
  const faire = async (ou, mode, f) => { const b = await (base = base || ouvrir().catch(e => { base = null; throw e; })); return new Promise((ok, non) => { const t = b.transaction(ou, mode), q = f(t.objectStore(ou)); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => non(t.error || new Error("espace refusé")); }); };
  const actif = () => { try { return localStorage.getItem(REG) !== "non"; } catch { return false; } };

  // ---------- pur, testé ----------
  const captures = etat => Object.entries(etat).filter(([, e]) => e && e.g);
  const propre = t => String(t || "").normalize("NFC").replace(/[<>:"/\\|?*\u0000-\u001f[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).replace(/[. ]+$/, "");
  const ext = o => ({ 0xff: "jpg", 0x47: "gif", 0x89: "png", 0x1a: "webm" })[o[0]] || "webp";
  const jeu = e => { const t = propre(e.titre) || "Sans titre"; return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(t) ? t + " _" : t; };   // noms réservés par Windows
  const nom = (id, e, o) => { const d = new Date(e.d || 0), n = x => String(x).padStart(2, "0"), l = propre(e.t); return `${d.getFullYear()}-${n(d.getMonth() + 1)}-${n(d.getDate())}${l ? " " + l : ""} [${id}].${ext(o)}`; };
  const idDe = f => (f.match(/\[([a-z0-9]+)\]\.\w+$/) || [])[1];
  const manquantes = (etat, ids) => captures(etat).filter(([id]) => !ids.has(id)).sort((a, b) => (b[1].d || 0) - (a[1].d || 0)).map(([id]) => id);   // les plus récentes d'abord
  const enTrop = (etat, ids) => captures(etat).length ? [...ids].filter(id => !(etat[id] && etat[id].g)) : [];   // liste vide = pas encore reçue : on ne jette rien

  // ---------- copies dans l'appareil ----------
  const lire = id => faire("img", "readonly", s => s.get(id)).catch(() => null);
  async function garder(id, o) { if (!actif() || E.ids.has(id)) return; await faire("img", "readwrite", s => s.put(o, id)); E.ids.add(id); }
  const oublier = id => { E.ids.delete(id); return faire("img", "readwrite", s => s.delete(id)).catch(() => {}); };
  // `tout` : déconnexion, le dossier choisi est oublié aussi (ses fichiers restent)
  async function vider(tout) { E.ids.clear(); await faire("img", "readwrite", s => s.clear()).catch(() => {}); if (tout) { E.dossier = null; E.acces = ""; E.fichiers.clear(); await faire("reg", "readwrite", s => s.clear()).catch(() => {}); } afficher(); }

  // ---------- dossier choisi ----------
  const tel = () => matchMedia("(pointer:coarse)").matches, dossierPossible = () => typeof showDirectoryPicker === "function";
  async function inventaire() {
    const f = new Map(); for await (const [, d] of E.dossier.entries()) if (d.kind === "directory") for await (const n of d.keys()) { const id = idDe(n); if (id) f.set(id, [d, n]); } E.fichiers = f;
  }
  // Copie déjà dans le dossier (appli réinstallée, données du navigateur effacées) : relue de là, sans rien télécharger
  async function relire(id) { const f = E.fichiers.get(id); if (!f) return null; try { return new Uint8Array(await (await (await f[0].getFileHandle(f[1])).getFile()).arrayBuffer()); } catch { return null; } }
  async function ecrireFichier(rep, n, donnees) { const f = await rep.getFileHandle(n, { create: true }), w = await f.createWritable(); try { await w.write(donnees); await w.close(); } catch (e) { await w.abort().catch(() => {}); await rep.removeEntry(n).catch(() => {}); throw e; } }
  async function choisir() {
    let d; try { d = await showDirectoryPicker({ id: "dig-captures", mode: "readwrite" }); } catch (e) { if (e.name !== "AbortError") toast("Dossier refusé : " + (e.message || e)); return; }
    E.dossier = d; E.acces = "granted"; await faire("reg", "readwrite", s => s.put(d, "dossier")).catch(() => {}); suivre();
  }
  async function rouvrir() { if (E.dossier) { E.acces = await E.dossier.requestPermission({ mode: "readwrite" }).catch(() => "denied"); if (E.acces !== "granted") toast("Accès au dossier refusé"); suivre(); } }

  // ---------- mise à jour ----------
  // Une chose à la fois, un seul onglet à la fois ; reprend là où elle s'est arrêtée
  function programmer() { clearTimeout(E.minuteur); E.minuteur = setTimeout(suivre, 2500); }
  async function suivre() {
    if (!E.h) return; if (E.tour) { E.encore = true; return; } E.tour = true;
    const passe = async verrou => { if (verrou !== null) await tour(); };
    try { E.erreur = ""; await (navigator.locks ? navigator.locks.request("dig-copies", { ifAvailable: true }, passe) : passe()); }
    catch (e) { console.warn("Copies", e); E.erreur = e.name === "QuotaExceededError" ? "plus de place pour Dig sur cet appareil" : e.name === "NotFoundError" ? "dossier introuvable, choisis-le à nouveau" : e.message || String(e); }
    finally { E.tour = false; E.etat = ""; afficher(); if (E.encore) { E.encore = false; programmer(); } }
  }
  async function tour() {
    const h = E.h, enLigne = h.connecte, vers = E.dossier && E.acces === "granted"; E.ids = new Set(await faire("img", "readonly", s => s.getAllKeys())); if (!enLigne()) return;
    for (const id of enTrop(h.etat(), E.ids)) await oublier(id);
    if (vers) { await inventaire(); if (tel()) await ecrireFichier(E.dossier, ".nomedia", new Uint8Array(0)).catch(e => console.info("Galerie", e.message)); }   // « .nomedia » : Android ne montre pas ces images dans la galerie
    if (actif()) {
      const l = manquantes(h.etat(), E.ids); let rate = 0;
      if (l.length && navigator.storage && navigator.storage.persist) await navigator.storage.persist().catch(() => {});
      for (const [k, id] of l.entries()) {
        if (!actif() || !enLigne()) break; if (!h.etat()[id]) continue;
        E.etat = `copie ${k + 1} sur ${l.length}`; afficher(); let o = null; try { o = vers && await relire(id); if (!o || !o.length) o = await h.telecharger(id); } catch (e) { console.warn("Copie", id, e); } if (!o || !o.length) { rate++; if (rate > 4) break; continue; }
        await garder(id, o); if (!h.etat()[id]) await oublier(id);
      }
      if (rate) E.erreur = `${rate} capture${rate > 1 ? "s" : ""} non copiée${rate > 1 ? "s" : ""}, nouvel essai plus tard`;
    }
    if (vers) {
      const l = manquantes(h.etat(), E.fichiers); let ecrits = 0;
      for (const [k, id] of l.entries()) {
        const e = h.etat()[id]; if (!e) continue; E.etat = `dossier, ${k + 1} sur ${l.length}`; afficher();
        const o = await lire(id) || (!enLigne() ? null : await h.telecharger(id).catch(() => null)); if (!o || !o.length) continue;
        const rep = await E.dossier.getDirectoryHandle(jeu(e), { create: true }), n = nom(id, e, o); await ecrireFichier(rep, n, o); E.fichiers.set(id, [rep, n]); ecrits++;
      }
      if (ecrits) await ecrireFichier(E.dossier, "dig-captures.json", JSON.stringify(h.etat(), null, 1));   // légendes, ordre et jeux, pour tout retrouver
    }
  }

  // ---------- affichage ----------
  function afficher() {
    const z = document.getElementById("copies"); if (!z || !E.h) return; const l = captures(E.h.etat()); z.hidden = !l.length || !E.h.connecte() && !E.ids.size; if (z.hidden) return;
    const n = l.filter(([id]) => E.ids.has(id)).length, f = l.filter(([id]) => E.fichiers.has(id)).length, mo = l.filter(([id]) => E.ids.has(id)).reduce((s, [, e]) => s + (e.z || 1e5), 0) / 1e6, $c = i => document.getElementById(i);
    $c("copiesEtat").textContent = [actif() ? `${n} sur ${l.length}${n ? ` (${mo < 10 ? mo.toFixed(1).replace(".", ",") : Math.round(mo)} Mo)` : ""}` : "désactivées", E.etat || E.erreur].filter(Boolean).join(", ");
    $c("copiesOui").checked = actif(); $c("copiesDossier").hidden = !dossierPossible(); if (!dossierPossible()) return;
    const pret = E.dossier && E.acces === "granted"; $c("copiesDossierTxt").textContent = !E.dossier ? "Aucun dossier choisi. " + (tel() ? "Crée un dossier « Dig » dans la mémoire interne, par exemple dans Documents, puis choisis-le." : "Crée un dossier rien que pour Dig, hors de OneDrive pour qu'il reste seulement sur ce PC (Images et Documents y sont souvent envoyés).") : pret ? `Dossier « ${E.dossier.name} » : ${f} capture${f > 1 ? "s" : ""} sur ${l.length}.` : `Dossier « ${E.dossier.name} » : le navigateur redemande ton accord. Choisis « Autoriser à chaque visite » pour ne plus avoir à le faire.`;
    $c("copiesRouvrir").hidden = !E.dossier || pret; $c("copiesChoisir").textContent = E.dossier ? "Changer de dossier" : "Choisir un dossier";
  }
  // h : { etat(), connecte(), telecharger(id) }
  async function init(h) {
    E.h = h; const $c = i => document.getElementById(i);
    $c("copiesOui").addEventListener("change", async e => { const oui = e.target.checked; try { localStorage.setItem(REG, oui ? "oui" : "non"); } catch {} if (!oui) await vider(); afficher(); suivre(); });
    $c("copiesChoisir").addEventListener("click", choisir); $c("copiesRouvrir").addEventListener("click", rouvrir);
    addEventListener("online", programmer);
    try { E.ids = new Set(await faire("img", "readonly", s => s.getAllKeys())); E.dossier = await faire("reg", "readonly", s => s.get("dossier")) || null; if (E.dossier) E.acces = await E.dossier.queryPermission({ mode: "readwrite" }); } catch (e) { console.warn("Copies", e); }
    afficher();
  }
  return { init, lire, garder, oublier, vider, programmer, suivre, afficher, nom, jeu, idDe, manquantes, enTrop, E };
})();
if (typeof module !== "undefined") module.exports = Copies;
