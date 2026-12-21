// Jeux — suggestions : logique de la page
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const LS_KEY = "jeux.played.v1";
const LIST_MAX = 40;

const state = { games: [], basePlayed: [], upcoming: [], robotDate: null, platform: "Tous", notoriete: "tres" };

const norm = t => (t || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/\(steam\)|™|®|©/g, "").replace(/[^a-z0-9]+/g, "");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n, d = 2) => (n == null || isNaN(n)) ? "–" : Number(n).toFixed(d).replace(".", ",");
const fmtInt = n => n == null ? "–" : Number(n).toLocaleString("fr-FR");

async function loadJSON(path, fallback) {
  try { const r = await fetch(path + "?v=" + Date.now()); return r.ok ? await r.json() : fallback; }
  catch { return fallback; }
}

// ---------- Mes jeux notés : base (played.json) + modifications locales ----------
function localEdits() { try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { return {}; } }
function saveEdits(e) { try { localStorage.setItem(LS_KEY, JSON.stringify(e)); } catch {} }
function playedList() {
  const edits = localEdits();
  const out = [];
  for (const p of state.basePlayed) {
    const e = edits[norm(p.title)];
    if (e && e.deleted) continue;
    out.push(e ? { ...p, ...e } : p);
  }
  const known = new Set(state.basePlayed.map(p => norm(p.title)));
  for (const [k, e] of Object.entries(edits)) if (!known.has(k) && !e.deleted) out.push(e);
  return out;
}
function setPlayed(title, note, tags) {
  const edits = localEdits();
  edits[norm(title)] = { title, note, tags: Scoring.normTags(tags) };
  saveEdits(edits); render();
}
function deletePlayed(title) {
  const edits = localEdits();
  edits[norm(title)] = { title, deleted: true };
  saveEdits(edits); render();
}

// ---------- Chargement et fusion des sources ----------
async function init() {
  const [sheet, links, steam, played, up, status] = await Promise.all([
    loadJSON("data/sheet_games.json", { games: [] }),
    loadJSON("data/sheet_steam.json", {}),
    loadJSON("data/steam_games.json", { games: [] }),
    loadJSON("data/played.json", { played: [] }),
    loadJSON("data/upcoming.json", { upcoming: [] }),
    loadJSON("data/robot_status.json", null),
  ]);
  state.status = status;
  state.links = links;
  state.basePlayed = played.played;
  state.upcoming = up.upcoming;
  state.robotDate = steam.updated;

  const games = [], byTitle = new Map(), appids = new Set();
  for (const g0 of sheet.games) {
    const g = { ...g0 };
    const l = links[g.title];
    // Seuls les liens sûrs (ou corrigés à la main) donnent une image ; une note n'est reprise que si elle n'est pas suspecte
    if (l && l.appid && (l.confidence === "sur" || l.confidence === "manuel")) {
      g.appid = l.appid; appids.add(l.appid);
      if (!g.metacritic && l.steamdb && !l.suspect) { g.steamdb = l.steamdb; g.steamdbN = l.steamdbN; }
    }
    games.push(g); byTitle.set(norm(g.title), g);
  }
  for (const s of steam.games) {
    const twin = byTitle.get(norm(s.title));
    if (appids.has(s.appid) || twin) {
      if (twin && !twin.appid) twin.appid = s.appid;
      continue;
    }
    games.push({ ...s, isNew: true });
  }
  state.games = games;

  const plats = ["Tous", ...new Set(games.map(g => g.platform).filter(Boolean))];
  $("#platforms").innerHTML = plats.map(p => `<button class="chip${p === "Tous" ? " on" : ""}" data-p="${esc(p)}">${esc(p)}</button>`).join("");
  render();
}

function compute() {
  const played = playedList();
  const weights = Scoring.tagWeights(played);
  const ref = Scoring.reference(state.games);
  const playedSet = new Set(played.map(p => norm(p.title)));
  for (const g of state.games) {
    g.s = Scoring.score(g, weights, ref);
    g.noto = Scoring.notoriete(g.s.popularite);
    g.played = playedSet.has(norm(g.title));
  }
  return { played, weights };
}

// ---------- Rendu ----------
function card(g, weights, rank) {
  const tags = Scoring.normTags(g.tags);
  const top = tags.map((t, i) => ({ t, v: (weights[t] || 0) / (i + 1) })).filter(x => x.v)
    .sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 4);
  const img = g.image || (g.appid ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/capsule_231x87.jpg` : null);
  const thumb = img ? `<img loading="lazy" src="${esc(img)}" alt="" onerror="this.remove()"><div class="ph">${esc(g.title[0] || "?")}</div>`
                    : `<div class="ph">${esc(g.title[0] || "?")}</div>`;
  const date = g.releaseDate ? new Date(g.releaseDate).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : (g.year || "");
  const links = g.appid ? `<a href="https://store.steampowered.com/app/${g.appid}/" target="_blank" rel="noopener">Steam</a> · <a href="https://steamdb.info/app/${g.appid}/" target="_blank" rel="noopener">SteamDB</a>` : "";
  return `<li class="card${g.played ? " done" : ""}" data-title="${esc(g.title)}">
    ${rank ? `<span class="rank">${rank}</span>` : ""}
    <div class="thumb">${thumb}</div>
    <div class="body">
      <div class="title">${esc(g.title)} ${g.isNew ? '<span class="badge">nouveau</span>' : ""}${g.played ? '<span class="badge gray">noté</span>' : ""}</div>
      <div class="sub">${esc(g.platform || "")} · ${esc(date)}${g.hltb ? ` · ${fmt(g.hltb, 1)} h` : ""} · ${g.steamdb ? `SteamDB ${fmt(g.steamdb, 1)} %` : g.metacritic ? `Metacritic ${g.metacritic.critic}` : ""} · ${fmtInt(g.steamdbN || (g.metacritic && g.metacritic.userN))} avis</div>
      <div class="tags">${top.map(x => `<span class="tag ${x.v > 0 ? "pos" : "neg"}">${esc(x.t)}</span>`).join("")}</div>
      <details><summary>Détail</summary>
        <div class="detail">
          <div>Note de base <b>${fmt(g.s.total)}</b> · âge <b>${fmt(g.s.annee - g.s.total)}</b> · goûts <b>${fmt(g.s.tag / 5)}</b> · durée <b>${fmt(g.s.final - g.s.perso)}</b></div>
          <div class="alltags">${tags.map(t => `<span class="tag ${weights[t] > 0 ? "pos" : weights[t] < 0 ? "neg" : ""}">${esc(t)}</span>`).join("")}</div>
          <div class="row">${links}<button class="btn small rate">${g.played ? "Modifier ma note" : "J'ai fini → noter"}</button></div>
        </div>
      </details>
    </div>
    <div class="score" title="Score final (comme la colonne Score du sheet)">${fmt(g.s.final)}</div>
  </li>`;
}

function matches(g, q) {
  if (!q) return true;
  return norm(g.title).includes(norm(q)) || Scoring.normTags(g.tags).some(t => t.includes(q.toLowerCase()));
}

function render() {
  const { played, weights } = compute();
  const q = $("#search").value.trim();
  const hide = $("#hidePlayed").checked;
  const pool = state.games.filter(g => (state.platform === "Tous" || g.platform === state.platform)
    && !(hide && g.played) && matches(g, q)).sort((a, b) => b.s.final - a.s.final);
  for (const col of $$(".col")) {
    const list = pool.filter(g => g.noto === col.dataset.n).slice(0, LIST_MAX);
    $(".list", col).innerHTML = list.map((g, i) => card(g, weights, i + 1)).join("") || `<li class="empty">Aucun jeu</li>`;
    col.classList.toggle("on", col.dataset.n === state.notoriete);
  }

  // Nouveautés
  const news = state.games.filter(g => g.isNew).sort((a, b) => b.s.final - a.s.final);
  $("#newList").innerHTML = news.map((g, i) => card(g, weights, i + 1)).join("")
    || `<li class="empty">Pas encore de données : le robot GitHub remplira cette liste à son premier passage.</li>`;
  renderRobot(news.length);
  $("#upcoming").innerHTML = state.upcoming.map(u => `<li><span>${esc(u.title)}</span><span class="meta">${esc(u.date)}</span></li>`).join("");

  // Mes jeux
  const pq = $("#searchPlayed").value.trim();
  const edits = localEdits();
  const rows = played.filter(p => matches(p, pq)).sort((a, b) => (b.note ?? -1) - (a.note ?? -1));
  $("#playedBody").innerHTML = rows.map(p => `<tr data-title="${esc(p.title)}">
      <td>${esc(p.title)}${edits[norm(p.title)] ? ' <span class="badge">modifié</span>' : ""}</td>
      <td><b>${fmt(p.note, p.note % 1 ? 1 : 0)}</b></td>
      <td class="meta">${esc(Scoring.normTags(p.tags).slice(0, 6).join(", "))}</td>
      <td class="acts"><button class="btn small ghost edit">Modifier</button><button class="btn small ghost del" title="Supprimer">✕</button></td></tr>`).join("");
  const nb = Object.keys(edits).length;
  $("#playedInfo").textContent = `${played.length} jeux notés · moyenne ${fmt(played.reduce((s, p) => s + (p.note || 0), 0) / (played.length || 1))}`
    + (nb ? ` · ${nb} modification(s) gardée(s) dans ce navigateur — « Exporter » pour les mettre dans le dépôt` : "");

  // Goûts
  const tw = Object.entries(weights).filter(([, v]) => v);
  const max = Math.max(...tw.map(([, v]) => Math.abs(v)), 1);
  const bar = ([t, v]) => `<li><span>${esc(t)}</span><span class="bar ${v > 0 ? "pos" : "neg"}" style="width:${Math.abs(v) / max * 100}%"></span><b>${fmt(v)}</b></li>`;
  $("#bestTags").innerHTML = tw.sort((a, b) => b[1] - a[1]).slice(0, 15).map(bar).join("");
  $("#worstTags").innerHTML = tw.sort((a, b) => a[1] - b[1]).slice(0, 15).map(bar).join("");
}

// ---------- Bilan du robot et liens à vérifier ----------
function renderRobot(nbNews) {
  const st = state.status;
  const el = $("#robotInfo"), tab = $('#tabs button[data-tab="nouveautes"]');
  if (!st) { el.innerHTML = "Le robot n'a pas encore écrit de bilan."; return; }
  const h = Math.round((Date.now() - Date.parse(st.finished)) / 36e5);
  const bad = !st.ok || h > 36;
  tab.classList.toggle("alert", bad);
  el.innerHTML = `<span class="dot ${bad ? "bad" : "good"}"></span> Robot : il y a ${h} h · `
    + `+${st.new_games_added} nouveautés, ${st.new_games_updated} mises à jour · ${st.sheet_refreshed} notes du sheet rafraîchies`
    + (st.calibration ? ` · écart moyen avec tes relevés SteamDB : ${fmt(st.calibration.ecart_absolu_moyen, 1)} pt` : "")
    + (st.problems.length ? `<br><b>${st.problems.map(esc).join("<br>")}</b>` : "")
    + ` · ${nbNews} sorties récentes affichées`;
  const rows = Object.entries(state.links || {})
    .filter(([, l]) => l.suspect || l.confidence === "doute" || l.confidence === "introuvable")
    .map(([t, l]) => `<li><span>${esc(t)}</span><span class="meta">${
      l.suspect ? `note Steam ${fmt(l.suspect.steamdb, 1)} contre ${fmt(l.suspect.sheet, 1)} dans le sheet`
      : l.confidence === "doute" ? `relié à « ${esc(l.name)} » ?` : "pas trouvé sur Steam"}${
      l.appid ? ` · <a href="https://store.steampowered.com/app/${l.appid}/" target="_blank" rel="noopener">voir</a>` : ""}</span></li>`);
  $("#toCheck").innerHTML = rows.join("") || `<li class="meta">Rien à vérifier.</li>`;
}

// ---------- Notation ----------
function openRate(title, game) {
  const p = playedList().find(x => norm(x.title) === norm(title || ""));
  $("#rateTitle").textContent = title ? title : "Ajouter un jeu noté";
  $("#rateNameRow").style.display = title ? "none" : "";
  $("#rateName").value = title || "";
  $("#rateNote").value = p ? p.note : "";
  $("#rateTags").value = Scoring.normTags((p && p.tags && p.tags.length ? p.tags : game && game.tags) || []).join(", ");
  const dlg = $("#rateDlg");
  dlg.onclose = () => {
    if (dlg.returnValue !== "ok") return;
    const name = (title || $("#rateName").value).trim();
    const note = parseFloat($("#rateNote").value);
    if (name && !isNaN(note)) setPlayed(name, note, $("#rateTags").value);
  };
  dlg.returnValue = ""; dlg.showModal();
}

// ---------- Événements ----------
$("#tabs").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  $$("#tabs button").forEach(x => x.classList.toggle("on", x === b));
  $$(".tab").forEach(t => t.classList.toggle("on", t.id === b.dataset.tab));
});
$("#notoSeg").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  state.notoriete = b.dataset.n;
  $$("#notoSeg button").forEach(x => x.classList.toggle("on", x === b));
  render();
});
$("#platforms").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  state.platform = b.dataset.p;
  $$("#platforms button").forEach(x => x.classList.toggle("on", x === b));
  render();
});
$("#search").addEventListener("input", render);
$("#searchPlayed").addEventListener("input", render);
$("#hidePlayed").addEventListener("change", render);
document.addEventListener("click", e => {
  const r = e.target.closest(".rate");
  if (r) { const t = r.closest(".card").dataset.title; openRate(t, state.games.find(g => g.title === t)); return; }
  const ed = e.target.closest(".edit");
  if (ed) { openRate(ed.closest("tr").dataset.title); return; }
  const del = e.target.closest(".del");
  if (del) { const t = del.closest("tr").dataset.title; if (confirm(`Retirer « ${t} » de tes jeux notés ?`)) deletePlayed(t); }
});
$("#addPlayed").addEventListener("click", () => openRate(null));
$("#exportPlayed").addEventListener("click", () => {
  const list = playedList().map(p => ({ title: p.title, tags: Scoring.normTags(p.tags), note: p.note }));
  const blob = new Blob([JSON.stringify({ played: list }, null, 1)], { type: "application/json" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "played.json" });
  a.click(); URL.revokeObjectURL(a.href);
});

init();
