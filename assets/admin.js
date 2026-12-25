"use strict";

const $ = (s) => document.querySelector(s);
const LS_KEY = "op_blog_admin_v1";

function log(msg) {
  const el = $("#log");
  const time = new Date().toLocaleTimeString("uk-UA");
  el.textContent += `[${time}] ${msg}\n`;
  el.scrollTop = el.scrollHeight;
}
function toast(text) {
  const t = $("#toast");
  t.textContent = text; t.hidden = false;
  clearTimeout(t._timer);
  t._timer = setTimeout(() => { t.hidden = true; }, 3200);
}
const esc = (v = "") => String(v).replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

function settings() {
  return {
    owner: $("#owner").value.trim(),
    repo: $("#repo").value.trim(),
    branch: $("#branch").value.trim() || "main",
    token: $("#token").value.trim()
  };
}
function saveSettings() {
  localStorage.setItem(LS_KEY, JSON.stringify(settings()));
}
function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
    if (s.owner) $("#owner").value = s.owner;
    if (s.repo) $("#repo").value = s.repo;
    if (s.branch) $("#branch").value = s.branch;
    if (s.token) $("#token").value = s.token;
    return !!s.token;
  } catch { return false; }
}

async function api(path, options = {}) {
  const { token } = settings();
  if (!token) throw new Error("Спочатку вставте GitHub-токен у розділі 1.");
  const r = await fetch("https://api.github.com" + path, {
    ...options,
    headers: {
      "Authorization": "Bearer " + token,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const hint = r.status === 401 ? " Токен недійсний або прострочений."
      : r.status === 403 ? " Немає прав: перевірте, що вас додали collaborator-ом і токен має Contents: Read and write саме для цього репозиторію."
      : r.status === 404 ? " Не знайдено: перевірте власника, назву репозиторію та доступ до нього."
      : r.status === 409 || r.status === 422 ? " Файл змінився на GitHub — спробуйте ще раз."
      : "";
    throw new Error(`GitHub відповів ${r.status}: ${data.message || "помилка"}.${hint}`);
  }
  return data;
}

const repoPath = () => {
  const { owner, repo } = settings();
  if (!owner || !repo) throw new Error("Вкажіть власника й назву репозиторію.");
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
};

// UTF-8 <-> base64 без втрати українських літер
const utf8ToB64 = (str) => {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const b64ToUtf8 = (b64) => {
  const bin = atob(b64.replace(/\s/g, ""));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
};
async function fileToB64(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000)
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function getJsonFile(path, fallback) {
  const { branch } = settings();
  try {
    const data = await api(`${repoPath()}/contents/${path}?ref=${encodeURIComponent(branch)}`);
    return { sha: data.sha, value: JSON.parse(b64ToUtf8(data.content)) };
  } catch (e) {
    if (String(e.message).includes("404")) return { sha: null, value: fallback };
    throw e;
  }
}

async function putFile(path, contentB64, message, sha) {
  const { branch } = settings();
  const body = { message, content: contentB64, branch };
  if (sha) body.sha = sha;
  return api(`${repoPath()}/contents/${path}`, { method: "PUT", body: JSON.stringify(body) });
}

async function putJsonFile(path, value, message, sha) {
  return putFile(path, utf8ToB64(JSON.stringify(value, null, 2) + "\n"), message, sha);
}

const slugify = (s = "") => s.toLowerCase()
  .replace(/[а-яёіїєґ]/gi, c => ({
    а:"a",б:"b",в:"v",г:"g",ґ:"g",д:"d",е:"e",є:"ye",ж:"zh",з:"z",и:"y",і:"i",ї:"yi",
    й:"y",к:"k",л:"l",м:"m",н:"n",о:"o",п:"p",р:"r",с:"s",т:"t",у:"u",ф:"f",х:"kh",
    ц:"ts",ч:"ch",ш:"sh",щ:"shch",ъ:"",ы:"y",ь:"",э:"e",ю:"yu",я:"ya",ё:"yo"
  }[c.toLowerCase()] ?? ""))
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "post";

function mediaKind(file) {
  if (!file) return "text";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("image/")) return "photo";
  throw new Error("Підтримуються тільки фото й відео.");
}

async function uploadMedia(file, folder, title) {
  const max = 95 * 1024 * 1024;
  if (file.size > max) throw new Error(`Файл завеликий (${(file.size/1048576).toFixed(0)} МБ). GitHub приймає до 100 МБ — стисніть відео до 720p.`);
  if (file.size > 25 * 1024 * 1024)
    log(`⚠️ Файл ${(file.size/1048576).toFixed(0)} МБ — завантаження може зайняти хвилину. Не закривайте сторінку.`);
  const ext = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
  const now = new Date();
  const stamp = now.toISOString().slice(0, 10);
  const rand = Math.random().toString(36).slice(2, 8);
  const path = `media/${folder}/${stamp}-${slugify(title || file.name)}-${rand}.${ext}`;
  log(`Завантажую файл → ${path} …`);
  await putFile(path, await fileToB64(file), `media: ${path}`);
  log("Файл завантажено ✅");
  return path;
}

async function withBusy(btn, fn) {
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = "Працюю…";
  try { await fn(); }
  catch (e) { log("❌ " + e.message); toast("Помилка — дивіться журнал унизу"); }
  finally { btn.disabled = false; btn.textContent = old; }
}

function bindPreview(inputId, previewId) {
  $(inputId).addEventListener("change", () => {
    const file = $(inputId).files[0];
    const box = $(previewId);
    if (!file) { box.style.display = "none"; box.innerHTML = ""; return; }
    const url = URL.createObjectURL(file);
    box.innerHTML = file.type.startsWith("video/")
      ? `<video src="${url}" controls playsinline></video>`
      : `<img src="${url}" alt="">`;
    box.style.display = "block";
    log(`Вибрано: ${file.name} (${(file.size/1048576).toFixed(1)} МБ)`);
  });
}
bindPreview("#postFile", "#postPreview");
bindPreview("#storyFile", "#storyPreview");
bindPreview("#avatarFile", "#avatarPreview");

$("#saveAccess").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  saveSettings();
  log("Перевіряю доступ до репозиторію…");
  const repo = await api(repoPath());
  if (repo.permissions && !repo.permissions.push)
    throw new Error("Доступ є, але без права запису (push). Попросіть Дениса дати роль Write у collaborators.");
  log(`✅ Доступ є: ${repo.full_name} (${repo.private ? "приватний" : "публічний"}). Можна публікувати!`);
  toast("Доступ підтверджено ✅");
}));

$("#clearAccess").addEventListener("click", () => {
  localStorage.removeItem(LS_KEY);
  $("#token").value = "";
  log("Токен видалено з цього пристрою.");
  toast("Токен забуто");
});

$("#publishPost").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  saveSettings();
  const file = $("#postFile").files[0] || null;
  const title = $("#postTitle").value.trim();
  const caption = $("#postCaption").value.trim();
  if (!file && !title && !caption) throw new Error("Додайте фото/відео або напишіть текст поста.");
  const type = mediaKind(file);
  const media = file ? await uploadMedia(file, "posts", title || caption) : "";
  log("Додаю пост у стрічку…");
  const { sha, value } = await getJsonFile("data/posts.json", { posts: [] });
  const post = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    type, title, caption, media,
    date: new Date().toISOString(),
    pinned: $("#postPinned").checked
  };
  value.posts = [post, ...(value.posts || [])];
  await putJsonFile("data/posts.json", value, `post: ${title || caption.slice(0, 60) || type}`, sha);
  log("🎉 Пост опубліковано! Сайт оновиться за 1–2 хвилини — оновіть сторінку блогу.");
  toast("Пост опубліковано 🎉");
  $("#postFile").value = ""; $("#postTitle").value = ""; $("#postCaption").value = "";
  $("#postPinned").checked = false;
  $("#postPreview").style.display = "none";
}));

$("#publishStory").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  saveSettings();
  const file = $("#storyFile").files[0] || null;
  const caption = $("#storyCaption").value.trim();
  if (!file && !caption) throw new Error("Додайте фото/відео або текст історії.");
  const type = mediaKind(file);
  const media = file ? await uploadMedia(file, "stories", caption) : "";
  const ttl = $("#storyTtl").value;
  const expiresAt = ttl === "forever" ? null
    : new Date(Date.now() + (ttl === "7d" ? 7 : 1) * 864e5).toISOString();
  log("Додаю історію…");
  const { sha, value } = await getJsonFile("data/stories.json", { stories: [] });
  value.stories = [{
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    type, caption, media, date: new Date().toISOString(), expiresAt
  }, ...(value.stories || [])];
  await putJsonFile("data/stories.json", value, `story: ${caption.slice(0, 60) || type}`, sha);
  log("🎉 Історію опубліковано! Сайт оновиться за 1–2 хвилини.");
  toast("Історію опубліковано 🎉");
  $("#storyFile").value = ""; $("#storyCaption").value = "";
  $("#storyPreview").style.display = "none";
}));

$("#saveProfile").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  saveSettings();
  const { sha, value } = await getJsonFile("data/profile.json", {});
  const avatarFile = $("#avatarFile").files[0] || null;
  const avatar = avatarFile ? await uploadMedia(avatarFile, "profile", "avatar") : (value.avatar || "");
  const profile = {
    ...value,
    name: $("#profileName").value.trim() || "Олександр Поталов",
    username: $("#profileUsername").value.trim().replace(/^@/, "") || "oleksandr.potalov",
    bio: $("#profileBio").value.trim(),
    avatar
  };
  await putJsonFile("data/profile.json", profile, "profile: update", sha);
  log("✅ Профіль збережено. Сайт оновиться за 1–2 хвилини.");
  toast("Профіль збережено ✅");
}));

async function loadManage() {
  saveSettings();
  log("Завантажую список публікацій…");
  const [postsData, storiesData] = await Promise.all([
    getJsonFile("data/posts.json", { posts: [] }),
    getJsonFile("data/stories.json", { stories: [] })
  ]);
  const item = (kind, x) => {
    const media = x.media
      ? (x.type === "video"
          ? `<video src="${esc(x.media)}" muted preload="metadata"></video>`
          : `<img src="${esc(x.media)}" alt="">`)
      : `<span style="width:58px;height:58px;border-radius:12px;background:#f5f0e8;display:grid;place-items:center;font-size:24px;flex:0 0 auto">✍️</span>`;
    return `<div class="manage-item">${media}
      <div class="grow"><strong>${esc(x.title || x.caption || "(без підпису)")}</strong>
      <small>${kind === "posts" ? "Пост" : "Історія"} · ${esc(x.type)} · ${new Date(x.date).toLocaleString("uk-UA")}</small></div>
      <button class="btn btn-ghost danger" data-delete-kind="${kind}" data-delete-id="${esc(x.id)}">Видалити</button>
    </div>`;
  };
  const html = [
    ...(postsData.value.posts || []).map(p => item("posts", p)),
    ...(storiesData.value.stories || []).map(s => item("stories", s))
  ].join("");
  $("#manageList").innerHTML = html || '<p class="muted">Публікацій поки немає.</p>';
  log("Список готовий.");
}

$("#loadManage").addEventListener("click", (e) => withBusy(e.currentTarget, loadManage));

$("#manageList").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-delete-id]");
  if (!btn) return;
  if (!confirm("Видалити цю публікацію зі стрічки?")) return;
  await withBusy(btn, async () => {
    const kind = btn.dataset.deleteKind;
    const path = `data/${kind}.json`;
    const { sha, value } = await getJsonFile(path, { [kind]: [] });
    value[kind] = (value[kind] || []).filter(x => x.id !== btn.dataset.deleteId);
    await putJsonFile(path, value, `${kind}: delete ${btn.dataset.deleteId}`, sha);
    log("🗑 Видалено. Сайт оновиться за 1–2 хвилини.");
    await loadManage();
  });
});

if (loadSettings()) log("Токен уже збережено на цьому пристрої — можна публікувати. Якщо щось піде не так, натисніть «Зберегти й перевірити».");
else log("Вітаємо! Спочатку виконайте розділ 1 (доступ), потім публікуйте пости й історії.");
