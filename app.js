const C = window.CONFIG;
const tg = window.Telegram && Telegram.WebApp;
const $ = id => document.getElementById(id);
const API = `https://api.github.com/repos/${C.owner}/${C.repo}/contents/${C.file}`;

let data = { items: [], tracks: [] };
let me = Object.keys(C.users)[0];
let filter = "all";
let trackIdx = 0;
let ctrl = null;
let isPaused = true;
let seeking = false;

const getToken = () => localStorage.getItem("gh_token") || "";
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const safeUrl = u => /^https?:\/\//i.test(u) ? u : "";
const b64enc = s => btoa(unescape(encodeURIComponent(s)));
const b64dec = s => decodeURIComponent(escape(atob(s.replace(/\n/g, ""))));
const fmt = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

function setStatus(t) { $("syncStatus").textContent = t; }

/* ---------- Telegram ---------- */
function initTelegram() {
  if (!tg) return;
  tg.ready();
  tg.expand();
  try { tg.setHeaderColor("#0b0d10"); tg.setBackgroundColor("#0b0d10"); } catch (e) {}
  const u = tg.initDataUnsafe && tg.initDataUnsafe.user;
  if (!u) return;
  const found = Object.entries(C.users).find(([, v]) => v.tgId && v.tgId === u.id);
  if (found) me = found[0];
  else if (C.restrictToTelegramIds) $("denied").hidden = false;
}

/* ---------- GitHub JSON ---------- */
async function loadData() {
  try {
    let res;
    if (getToken()) {
      res = await fetch(`${API}?ref=${C.branch}`, {
        headers: { Authorization: `Bearer ${getToken()}`, Accept: "application/vnd.github.raw+json" },
        cache: "no-store"
      });
    } else {
      res = await fetch(`${C.file}?t=${Date.now()}`, { cache: "no-store" });
    }
    if (!res.ok) throw new Error(res.status);
    data = await res.json();
    data.items ||= []; data.tracks ||= [];
    setStatus(getToken() ? "Синхронизировано · можно редактировать" : "Только чтение · добавь токен в ⚙");
  } catch (e) {
    setStatus("Не удалось загрузить data.json");
  }
}

async function mutate(fn) {
  if (!getToken()) { $("settings").classList.add("open"); return false; }
  setStatus("Сохраняю…");
  try {
    const h = { Authorization: `Bearer ${getToken()}`, Accept: "application/vnd.github+json" };
    const cur = await fetch(`${API}?ref=${C.branch}`, { headers: h, cache: "no-store" });
    if (!cur.ok) throw new Error("get " + cur.status);
    const meta = await cur.json();
    const fresh = JSON.parse(b64dec(meta.content));
    fresh.items ||= []; fresh.tracks ||= [];
    fn(fresh);
    const put = await fetch(API, {
      method: "PUT", headers: h,
      body: JSON.stringify({
        message: `update by ${me}`,
        content: b64enc(JSON.stringify(fresh, null, 2)),
        sha: meta.sha, branch: C.branch
      })
    });
    if (!put.ok) throw new Error("put " + put.status);
    data = fresh;
    setStatus("Сохранено ✓ (сайт обновится через пару минут)");
    return true;
  } catch (e) {
    setStatus("Ошибка сохранения: " + e.message);
    return false;
  }
}

/* ---------- Wishlist ---------- */
function renderProfiles() {
  $("profiles").innerHTML = Object.entries(C.users).map(([k, v]) =>
    `<button class="profile ${k === me ? "active" : ""}" data-u="${k}">${esc(v.name)}</button>`).join("");
  $("profiles").querySelectorAll(".profile").forEach(b => b.onclick = () => { me = b.dataset.u; renderAll(); });
}

function renderList() {
  const list = data.items.filter(i => i.user === me && (filter === "all" || i.status === filter));
  const pr = { low: "Можно потом", medium: "Хочется", high: "Очень хочется" };
  const st = { reserved: "Забронировано", done: "Подарено" };
  $("wishlist").innerHTML = list.length ? list.map(i => `
    <article class="card ${i.status === "done" ? "done" : ""}">
      <div>
        <h3>${esc(i.title)}</h3>
        ${safeUrl(i.link) ? `<a href="${esc(safeUrl(i.link))}" target="_blank" rel="noopener">Открыть ссылку</a>` : ""}
        <div class="meta">
          <span class="badge ${esc(i.priority)}">${pr[i.priority] || ""}</span>
          ${i.price ? `<span>${esc(i.price)} ₽</span>` : ""}
          ${st[i.status] ? `<span class="badge ${esc(i.status)}">${st[i.status]}</span>` : ""}
        </div>
      </div>
      <div class="card-actions">
        <button class="icon-btn" data-a="reserve" data-id="${i.id}" title="Забронировать">🎁</button>
        <button class="icon-btn" data-a="done" data-id="${i.id}" title="Подарено">✓</button>
        <button class="icon-btn del" data-a="del" data-id="${i.id}" title="Удалить">✕</button>
      </div>
    </article>`).join("") : `<div class="empty">Пока пусто</div>`;
}

$("wishlist").addEventListener("click", async e => {
  const b = e.target.closest("button[data-a]");
  if (!b) return;
  const id = Number(b.dataset.id), a = b.dataset.a;
  await mutate(d => {
    const it = d.items.find(x => x.id === id);
    if (!it) return;
    if (a === "del") d.items = d.items.filter(x => x.id !== id);
    if (a === "reserve") it.status = it.status === "reserved" ? "wanted" : "reserved";
    if (a === "done") it.status = it.status === "done" ? "wanted" : "done";
  });
  renderList();
});

$("addBtn").onclick = async () => {
  const title = $("title").value.trim();
  if (!title) return;
  const item = {
    id: Date.now(), user: me, title,
    link: $("link").value.trim(), price: $("price").value,
    priority: $("priority").value, status: "wanted"
  };
  if (await mutate(d => d.items.push(item))) {
    $("title").value = $("link").value = $("price").value = "";
  }
  renderList();
};

$("filters").onclick = e => {
  const b = e.target.closest("button");
  if (!b) return;
  filter = b.dataset.f;
  $("filters").querySelectorAll("button").forEach(x => x.classList.toggle("active", x === b));
  renderList();
};

/* ---------- Spotify player ---------- */
function toUri(url) {
  const m = url.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(track|album|playlist|episode)\/([A-Za-z0-9]+)/);
  if (m) return `spotify:${m[1]}:${m[2]}`;
  return /^spotify:(track|album|playlist|episode):[A-Za-z0-9]+$/.test(url) ? url : "";
}

function renderTracks() {
  $("trackList").innerHTML = data.tracks.map((t, i) => `
    <li class="${i === trackIdx ? "current" : ""}" data-i="${i}">
      <span>${esc(t.title || t.uri)}</span>
      <button class="rm" data-rm="${i}">✕</button>
    </li>`).join("");
  const t = data.tracks[trackIdx];
  $("nowTitle").textContent = t ? (t.title || t.uri) : "Плейлист пуст";
}

function playIndex(i, autoplay = true) {
  if (!data.tracks.length) return;
  trackIdx = (i + data.tracks.length) % data.tracks.length;
  renderTracks();
  if (ctrl) {
    ctrl.loadEntity(data.tracks[trackIdx].uri);
    if (autoplay) setTimeout(() => ctrl.play(), 600);
  }
}

window.onSpotifyIframeApiReady = IFrameAPI => {
  const first = data.tracks[0];
  IFrameAPI.createController($("spotifyEmbed"),
    { uri: first ? first.uri : "spotify:track:0Lr4kGOYn9l83EjuK6cZFQ", width: "100%", height: 152 },
    c => {
      ctrl = c;
      c.addListener("playback_update", ev => {
        const { isPaused: p, position, duration } = ev.data;
        isPaused = p;
        $("playBtn").textContent = p ? "▶" : "⏸";
        $("curTime").textContent = fmt(position);
        $("durTime").textContent = fmt(duration);
        if (!seeking && duration) $("progressBar").value = Math.round(position / duration * 1000);
        if (duration && position >= duration - 300 && data.tracks.length > 1) playIndex(trackIdx + 1);
      });
    });
};

$("playBtn").onclick = () => ctrl && ctrl.togglePlay();
$("prevBtn").onclick = () => playIndex(trackIdx - 1);
$("nextBtn").onclick = () => playIndex(trackIdx + 1);
$("progressBar").onpointerdown = () => seeking = true;
$("progressBar").onchange = e => {
  seeking = false;
  if (!ctrl) return;
  const dur = $("durTime").textContent.split(":");
  const total = (Number(dur[0]) * 60 + Number(dur[1]));
  ctrl.seek(Math.floor(total * e.target.value / 1000));
};
$("drawerBtn").onclick = () => $("drawer").classList.toggle("open");

$("trackList").onclick = async e => {
  const rm = e.target.closest("[data-rm]");
  if (rm) {
    const idx = Number(rm.dataset.rm);
    await mutate(d => d.tracks.splice(idx, 1));
    trackIdx = Math.min(trackIdx, Math.max(data.tracks.length - 1, 0));
    renderTracks();
    return;
  }
  const li = e.target.closest("li");
  if (li) playIndex(Number(li.dataset.i));
};

$("addTrackBtn").onclick = async () => {
  const uri = toUri($("trackUrl").value.trim());
  if (!uri) { setStatus("Не похоже на ссылку Spotify"); return; }
  const title = $("trackTitle").value.trim();
  if (await mutate(d => d.tracks.push({ uri, title }))) {
    $("trackUrl").value = $("trackTitle").value = "";
  }
  renderTracks();
};

/* ---------- Settings ---------- */
$("settingsBtn").onclick = () => { $("tokenInput").value = getToken(); $("settings").classList.add("open"); };
$("closeSettings").onclick = () => $("settings").classList.remove("open");
$("saveToken").onclick = async () => {
  localStorage.setItem("gh_token", $("tokenInput").value.trim());
  $("settings").classList.remove("open");
  await loadData();
  renderAll();
};

function renderAll() {
  renderProfiles();
  $("heroTitle").textContent = `Желания: ${C.users[me].name}`;
  renderList();
  renderTracks();
}

(async () => {
  initTelegram();
  await loadData();
  renderAll();
})();