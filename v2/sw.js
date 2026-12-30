/* Hors ligne, pour l'essai seulement (portée : /jeux/v2/). Garde la page et son code, rien d'autre : les données sont dans la base « dig2 », les boîtes et décors dans « dig.boites » (reserve.js).
   Ne répond à aucune demande hors de son dossier : l'appli actuelle, Sillons et Firebase n'y passent jamais. ?retirer=1 dans l'adresse d'inscription : il s'efface lui-même. */
const NOM = "dig2-9c423be8", FICHIERS = "./ aide.html boite.js?v=f0cf66bd calcul/ecran_gouts.js calcul/gouts.js calcul/moteur.js calcul/themes_v1.js clip.js coffre.js copies.js fluide.js garde.js gifvideo.js mediabunny.js medias/captures_v1.js medias/dev.js medias/dev_v1.js medias/films.js medias/jeux.js medias/lectures.js medias/series.js noyau/etat.js noyau/outils.js noyau/regles.js noyau/score.js nuage.js scoring.js travail.js".split(" "), RACINE = new URL("./", self.location).pathname, RETIRER = self.location.search.includes("retirer");
self.addEventListener("install", e => { self.skipWaiting(); if (!RETIRER) e.waitUntil(caches.open(NOM).then(c => c.addAll(FICHIERS.map(f => new Request(f, { cache: "reload" }))))); });
self.addEventListener("activate", e => e.waitUntil((async () => { for (const n of await caches.keys()) if (n.startsWith("dig2-") && (RETIRER || n !== NOM)) await caches.delete(n); if (RETIRER) await self.registration.unregister(); else await self.clients.claim(); })()));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url); if (RETIRER || e.request.method !== "GET" || u.origin !== self.location.origin || !u.pathname.startsWith(RACINE)) return;
  const page = e.request.mode === "navigate";   // la page : le réseau d'abord (3 s), sinon la copie. Le code : la copie de cette version
  e.respondWith((async () => { const c = await caches.open(NOM), cle = page ? "./" : e.request; if (!page) return (await c.match(cle, { ignoreSearch: true })) || fetch(e.request);
    const copie = await c.match(cle); try { return await Promise.race([fetch(e.request, { cache: "no-cache" }).then(r => { if (!r.ok) throw 0; return r; }), new Promise((_, n) => setTimeout(n, copie ? 3000 : 30000))]); } catch { return copie || Response.error(); } })());
});
