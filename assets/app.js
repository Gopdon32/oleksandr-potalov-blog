"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

let profile = {};
let posts = [];
let stories = [];
let filter = "all";
let view = "feed";
let storyIndex = 0;
let storyTimer = null;
let storyStartedAt = 0;
let storyDuration = 6000;

const esc = (v = "") => String(v).replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

const mediaUrl = (path = "") => {
  if (!path) return "";
  if (/^(https?:|data:|blob:)/i.test(path)) return path;
  return path.replace(/^\.?\//, "");
};

const fmtDate = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("uk-UA", { day: "numeric", month: "long", year: "numeric" }) +
    " · " + d.toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" });
};

const initials = (name = "Олександр Поталов") =>
  name.trim().split(/\s+/).slice(0, 2).map(x => x[0]).join("").toUpperCase() || "ОП";

async function loadJson(path, fallback) {
  try {
    const r = await fetch(path + "?v=" + Date.now(), { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } catch { return fallback; }
}

function toast(text) {
  const t = $("#toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.hidden = true; }, 2600);
}

function avatarHtml(cls = "post-avatar") {
  return profile.avatar
    ? `<span class="${cls}"><img src="${esc(mediaUrl(profile.avatar))}" alt="" onerror="this.parentNode.textContent='${esc(initials(profile.name))}'"></span>`
    : `<span class="${cls}">${esc(initials(profile.name))}</span>`;
}

function mediaHtml(item, controls = true) {
  const src = esc(mediaUrl(item.media));
  if (item.type === "video" && src) {
    return `<div class="post-media"><video src="${src}#t=0.1" ${controls ? "controls" : ""} playsinline preload="metadata"></video></div>`;
  }
  if (item.type === "photo" && src) {
    return `<div class="post-media"><img src="${src}" alt="${esc(item.title || item.caption || "Фото")}" loading="lazy"></div>`;
  }
  const text = item.title || item.caption || "";
  return text ? `<div class="post-text-only">${esc(text)}</div>` : "";
}

function likedIds() {
  try { return new Set(JSON.parse(localStorage.getItem("op_blog_likes") || "[]")); }
  catch { return new Set(); }
}

function postHtml(post) {
  const liked = likedIds().has(post.id);
  const textOnly = post.type === "text" || !post.media;
  return `<article class="post card" id="post-${esc(post.id)}" data-post-id="${esc(post.id)}">
    <div class="post-head">
      ${avatarHtml()}
      <div><strong>${esc(profile.name || "Олександр Поталов")}</strong><small>${esc(fmtDate(post.date))}</small></div>
      ${post.pinned ? '<span class="pin">📌 Закріплено</span>' : ""}
    </div>
    ${mediaHtml(post)}
    <div class="post-body">
      ${!textOnly && post.title ? `<h2 class="post-title">${esc(post.title)}</h2>` : ""}
      ${post.caption && (!textOnly || post.title) ? `<p class="post-caption">${esc(post.caption)}</p>` : ""}
      <div class="post-actions">
        <button class="action like-btn ${liked ? "liked" : ""}" data-like="${esc(post.id)}">${liked ? "❤️" : "🤍"} Подобається</button>
        <button class="action" data-share="${esc(post.id)}">↗ Поділитися</button>
        <button class="action" data-open="${esc(post.id)}">Відкрити</button>
      </div>
    </div>
  </article>`;
}

function renderPosts() {
  const list = posts.filter(p => filter === "all" || p.type === filter);
  const box = $("#posts");
  box.className = "posts" + (view === "grid" ? " grid" : "");
  box.innerHTML = list.map(postHtml).join("");
  $("#postsEmpty").hidden = list.length > 0;
}

function activeStories() {
  const now = Date.now();
  return stories.filter(s => !s.expiresAt || new Date(s.expiresAt).getTime() > now);
}

function renderStories() {
  const list = activeStories();
  $("#storiesEmpty").hidden = list.length > 0;
  $("#storiesRow").innerHTML = list.map((s, i) => {
    const src = esc(mediaUrl(s.media));
    const inner = s.type === "video" && src
      ? `<video src="${src}#t=0.1" muted playsinline preload="metadata"></video>`
      : s.type === "photo" && src
        ? `<img src="${src}" alt="">`
        : `<span class="story-fallback">✨</span>`;
    return `<button class="story-item" data-story="${i}">
      <span class="story-ring">${inner}</span>
      <span>${esc(s.caption || fmtDate(s.date).split("·")[0] || "Історія")}</span>
    </button>`;
  }).join("");
}

function renderProfile() {
  $("#profileName").textContent = profile.name || "Олександр Поталов";
  $("#profileUsername").textContent = "@" + (profile.username || "oleksandr.potalov").replace(/^@/, "");
  $("#profileBio").textContent = profile.bio || "";
  document.title = (profile.name || "Олександр Поталов") + " — блог";
  const av = $("#avatar");
  av.innerHTML = profile.avatar
    ? `<img src="${esc(mediaUrl(profile.avatar))}" alt="" onerror="this.parentNode.textContent='${esc(initials(profile.name))}'">`
    : esc(initials(profile.name));
  const sa = $("#storyAvatar");
  if (sa) sa.innerHTML = profile.avatar
    ? `<img src="${esc(mediaUrl(profile.avatar))}" alt="" onerror="this.parentNode.textContent='${esc(initials(profile.name))}'">`
    : esc(initials(profile.name));
  $("#statPosts").textContent = posts.length;
  $("#statVideos").textContent = posts.filter(p => p.type === "video").length;
  $("#statStories").textContent = activeStories().length;
}

function openPost(id) {
  const post = posts.find(p => p.id === id);
  if (!post) return;
  $("#postModalBox").innerHTML = postHtml(post);
  $("#postModal").hidden = false;
  document.body.style.overflow = "hidden";
  history.replaceState(null, "", "#post-" + id);
}

function closePost() {
  $("#postModal").hidden = true;
  $("#postModalBox").innerHTML = "";
  document.body.style.overflow = "";
  history.replaceState(null, "", location.pathname + location.search);
}

function stopStoryTimer() {
  if (storyTimer) cancelAnimationFrame(storyTimer);
  storyTimer = null;
}

function showStory(index) {
  const list = activeStories();
  if (!list.length) return closeStory();
  storyIndex = (index + list.length) % list.length;
  const s = list[storyIndex];
  const src = esc(mediaUrl(s.media));
  $("#storyDate").textContent = fmtDate(s.date);
  $("#storyCaption").textContent = s.caption || "";
  $("#storyMedia").innerHTML =
    s.type === "video" && src ? `<video id="storyVideo" src="${src}" autoplay playsinline controls></video>`
    : s.type === "photo" && src ? `<img src="${src}" alt="">`
    : `<div class="story-text">${esc(s.caption || "✨")}</div>`;
  if (s.type === "text") $("#storyCaption").textContent = "";
  $("#storyViewer").hidden = false;
  document.body.style.overflow = "hidden";

  stopStoryTimer();
  const video = $("#storyVideo");
  storyDuration = 6000;
  const startProgress = () => {
    storyStartedAt = performance.now();
    const tick = (now) => {
      const pct = Math.min(100, ((now - storyStartedAt) / storyDuration) * 100);
      $("#storyProgressBar").style.width = pct + "%";
      if (pct >= 100) {
        if (storyIndex < list.length - 1) showStory(storyIndex + 1);
        else closeStory();
        return;
      }
      storyTimer = requestAnimationFrame(tick);
    };
    storyTimer = requestAnimationFrame(tick);
  };
  if (video) {
    video.addEventListener("loadedmetadata", () => {
      storyDuration = Math.min(60000, Math.max(6000, (video.duration || 6) * 1000));
      startProgress();
    }, { once: true });
    video.addEventListener("ended", () => {
      if (storyIndex < list.length - 1) showStory(storyIndex + 1); else closeStory();
    }, { once: true });
    // Якщо метадані вже є або не прийдуть — прогрес все одно піде.
    setTimeout(() => { if (!storyTimer && !$("#storyViewer").hidden) startProgress(); }, 900);
  } else startProgress();
}

function closeStory() {
  stopStoryTimer();
  $("#storyViewer").hidden = true;
  $("#storyMedia").innerHTML = "";
  document.body.style.overflow = "";
}

document.addEventListener("click", async (e) => {
  const filterBtn = e.target.closest("[data-filter]");
  if (filterBtn) {
    filter = filterBtn.dataset.filter;
    $$("[data-filter]").forEach(b => b.classList.toggle("is-active", b === filterBtn));
    renderPosts(); return;
  }
  const viewBtn = e.target.closest("[data-view]");
  if (viewBtn) {
    view = viewBtn.dataset.view;
    $$("[data-view]").forEach(b => b.classList.toggle("is-active", b === viewBtn));
    renderPosts(); return;
  }
  const storyBtn = e.target.closest("[data-story]");
  if (storyBtn) { showStory(Number(storyBtn.dataset.story)); return; }

  const likeBtn = e.target.closest("[data-like]");
  if (likeBtn) {
    const id = likeBtn.dataset.like;
    const set = likedIds();
    set.has(id) ? set.delete(id) : set.add(id);
    localStorage.setItem("op_blog_likes", JSON.stringify([...set]));
    renderPosts();
    if (!$("#postModal").hidden) openPost(id);
    return;
  }
  const shareBtn = e.target.closest("[data-share]");
  if (shareBtn) {
    const url = location.origin + location.pathname + "#post-" + shareBtn.dataset.share;
    try {
      if (navigator.share) await navigator.share({ title: document.title, url });
      else { await navigator.clipboard.writeText(url); toast("Посилання скопійовано ✅"); }
    } catch {}
    return;
  }
  const openBtn = e.target.closest("[data-open]");
  if (openBtn) { openPost(openBtn.dataset.open); return; }

  if (view === "grid") {
    const card = e.target.closest(".posts.grid .post");
    if (card) openPost(card.dataset.postId);
  }
  if (e.target.closest("[data-close]") || e.target.id === "postModal") closePost();
});

$("#storyClose").addEventListener("click", closeStory);
$("#storyPrev").addEventListener("click", () => showStory(storyIndex - 1));
$("#storyNext").addEventListener("click", () => showStory(storyIndex + 1));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closePost(); closeStory(); }
  if (!$("#storyViewer").hidden && e.key === "ArrowRight") showStory(storyIndex + 1);
  if (!$("#storyViewer").hidden && e.key === "ArrowLeft") showStory(storyIndex - 1);
});

let dataSnapshot = "";

async function loadData() {
  const [p, po, st] = await Promise.all([
    loadJson("data/profile.json", {}),
    loadJson("data/posts.json", { posts: [] }),
    loadJson("data/stories.json", { stories: [] })
  ]);
  const snapshot = JSON.stringify([p, po, st]);
  if (snapshot === dataSnapshot) return false;
  dataSnapshot = snapshot;
  profile = p || {};
  posts = (po.posts || []).slice().sort((a, b) =>
    Number(!!b.pinned) - Number(!!a.pinned) || new Date(b.date) - new Date(a.date));
  stories = (st.stories || []).slice().sort((a, b) => new Date(b.date) - new Date(a.date));
  return true;
}

function renderAll() {
  renderProfile();
  renderStories();
  renderPosts();
}

async function refreshData() {
  // Не перемальовуємо, поки відкрито пост чи історію, щоб не скидати відео.
  if (!$("#postModal").hidden || !$("#storyViewer").hidden) return;
  if (await loadData()) renderAll();
}

(async function init() {
  await loadData();
  renderAll();
  const m = location.hash.match(/^#post-(.+)$/);
  if (m) openPost(decodeURIComponent(m[1]));
  // Нові публікації підтягуються самі: кожні 45 секунд і при поверненні на вкладку.
  // (GitHub Pages після публікації ще 1–2 хвилини перезбирає сайт.)
  setInterval(refreshData, 45000);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") refreshData();
  });
  window.addEventListener("focus", refreshData);
})();
