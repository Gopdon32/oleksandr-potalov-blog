"use strict";

/*
  Вхід за логіном і паролем без сервера.
  Денис один раз шифрує GitHub-токен (тільки цей репозиторій, Contents RW)
  паролем автора: PBKDF2-SHA256 600k -> AES-GCM. Зашифрований файл
  data/admin.enc.json лежить у публічному репозиторії, тому пароль має бути
  довгою фразою. Автор вводить логін+пароль, браузер розшифровує токен
  і публікує через GitHub API. Сесія — тільки sessionStorage цієї вкладки.
*/

const $ = (s) => document.querySelector(s);
const SESSION_KEY = "op_blog_session_v1";
const ENC_PATH = "data/admin.enc.json";
const ITERATIONS = 600000;

let session = null; // {owner, repo, branch, token, login}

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

/* ---------- base64 / utf8 ---------- */
const bytesToB64 = (bytes) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};
const b64ToBytes = (b64) => Uint8Array.from(atob(b64.replace(/\s/g, "")), c => c.charCodeAt(0));
const utf8ToB64 = (str) => bytesToB64(new TextEncoder().encode(str));
const b64ToUtf8 = (b64) => new TextDecoder().decode(b64ToBytes(b64));
async function fileToB64(file) {
  return bytesToB64(new Uint8Array(await file.arrayBuffer()));
}

/* ---------- шифрування доступу ---------- */
const normLogin = (v) => v.trim().toLowerCase();

async function deriveKey(login, password, salt, iterations) {
  const material = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(normLogin(login) + "\n" + password),
    "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    material, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

async function encryptAccess(login, password, payload) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(login, password, salt, ITERATIONS);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key,
    new TextEncoder().encode(JSON.stringify(payload)));
  return {
    v: 1,
    kdf: "PBKDF2-SHA256",
    iterations: ITERATIONS,
    salt: bytesToB64(salt),
    iv: bytesToB64(iv),
    data: bytesToB64(new Uint8Array(cipher)),
    note: "Доступ до адмінки блогу Олександра Поталова. Розшифровується логіном і паролем автора в браузері (admin.html)."
  };
}

async function decryptAccess(login, password, enc) {
  const key = await deriveKey(login, password, b64ToBytes(enc.salt), enc.iterations || ITERATIONS);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(enc.iv) }, key, b64ToBytes(enc.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

/* ---------- сесія ---------- */
function setSession(value, persist) {
  session = value;
  if (persist) sessionStorage.setItem(SESSION_KEY, JSON.stringify(value));
  $("#loginBox").hidden = !!value;
  $("#sessionBox").hidden = !value;
  $("#authorArea").hidden = !value;
  document.body.classList.toggle("authed", !!value);
  const pill = $("#authStatusPill");
  if (pill) pill.textContent = value ? `✅ Увійшли як ${value.login || "автор"}` : "🔒 Не увійшли";
  if (value) $("#sessionLogin").textContent = value.login || "автор";
}
function requireSession() {
  if (!session || !session.token) throw new Error("Спочатку увійдіть за логіном і паролем угорі сторінки.");
  return session;
}

/* ---------- GitHub API ---------- */
async function api(path, options = {}) {
  const { token } = requireSession();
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
    const hint = r.status === 401 ? " Токен недійсний або прострочений — Денису треба повторити налаштування з новим токеном."
      : r.status === 403 ? " Токен бачить репозиторій, але не має права запису. Відкрийте github.com/settings/personal-access-tokens → ваш токен → Repository access: Only select repositories → позначте цей репозиторій; Permissions → Contents → саме Read and write (за замовчуванням там Read-only!) → Update token. Потім поверніться сюди й натисніть кнопку ще раз — поля не зітруться."
      : r.status === 404 ? " Не знайдено: перевірте власника й назву репозиторію в налаштуванні."
      : r.status === 409 || r.status === 422 ? " Файл змінився — спробуйте ще раз."
      : "";
    throw new Error(`GitHub відповів ${r.status}: ${data.message || "помилка"}.${hint}`);
  }
  return data;
}
const repoPath = () => {
  const { owner, repo } = requireSession();
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
};

async function getJsonFile(path, fallback) {
  const { branch } = requireSession();
  try {
    const data = await api(`${repoPath()}/contents/${path}?ref=${encodeURIComponent(branch)}`);
    return { sha: data.sha, value: JSON.parse(b64ToUtf8(data.content)) };
  } catch (e) {
    if (String(e.message).includes("404")) return { sha: null, value: fallback };
    throw e;
  }
}
async function putFile(path, contentB64, message, sha) {
  const { branch } = requireSession();
  const body = { message, content: contentB64, branch };
  if (sha) body.sha = sha;
  return api(`${repoPath()}/contents/${path}`, { method: "PUT", body: JSON.stringify(body) });
}
const putJsonFile = (path, value, message, sha) =>
  putFile(path, utf8ToB64(JSON.stringify(value, null, 2) + "\n"), message, sha);

async function checkRepoAccess() {
  const repo = await api(repoPath());
  if (repo.permissions && !repo.permissions.push)
    throw new Error("Доступ є, але без права запису (push). Токен має мати Contents: Read and write.");
  return repo;
}

/* ---------- вхід / вихід / налаштування ---------- */
async function withBusy(btn, fn) {
  const old = btn.textContent;
  btn.disabled = true; btn.classList.add("is-busy"); btn.textContent = "Працюю…";
  try { await fn(); }
  catch (e) { log("❌ " + e.message); toast("Помилка — дивіться журнал унизу"); }
  finally { btn.disabled = false; btn.classList.remove("is-busy"); btn.textContent = old; }
}

$("#doLogin").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  const login = $("#loginName").value;
  const password = $("#loginPassword").value;
  if (!login.trim() || !password) throw new Error("Введіть логін і пароль.");
  log("Перевіряю логін і пароль…");
  const r = await fetch(ENC_PATH + "?v=" + Date.now(), { cache: "no-store" });
  if (r.status === 404)
    throw new Error("Доступ ще не створено. Денис має один раз виконати «Перше налаштування» нижче.");
  if (!r.ok) throw new Error("Не вдалося завантажити файл доступу (" + r.status + ").");
  const enc = await r.json();
  let payload;
  try {
    payload = await decryptAccess(login, password, enc);
  } catch {
    throw new Error("Невірний логін або пароль. Перевірте розкладку клавіатури й спробуйте ще раз.");
  }
  setSession({ ...payload, login: normLogin(login) }, true);
  $("#loginPassword").value = "";
  const repo = await checkRepoAccess();
  log(`✅ Вітаємо! Доступ до ${repo.full_name} підтверджено. Можна публікувати.`);
  toast("Ви увійшли ✅");
  loadProfileIntoForm();
}));

$("#loginPassword").addEventListener("keydown", (e) => {
  if (e.key === "Enter") $("#doLogin").click();
});

$("#doLogout").addEventListener("click", () => {
  sessionStorage.removeItem(SESSION_KEY);
  setSession(null, false);
  log("Ви вийшли. До наступного разу! 👋");
  toast("Ви вийшли");
});

$("#doSetup").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  const owner = $("#owner").value.trim();
  const repo = $("#repo").value.trim();
  const branch = $("#branch").value.trim() || "main";
  const token = $("#setupToken").value.trim();
  const login = $("#setupLogin").value;
  const password = $("#setupPassword").value;
  const password2 = $("#setupPassword2").value;

  if (!owner || !repo) throw new Error("Вкажіть власника й назву репозиторію.");
  if (!token) throw new Error("Вставте GitHub-токен.");
  if (!normLogin(login)) throw new Error("Придумайте логін для автора.");
  if (password.length < 10)
    throw new Error("Пароль закороткий: мінімум 10 символів, краще фраза з 4+ слів. Зашифрований файл публічний — короткий пароль підберуть.");
  if (password !== password2) throw new Error("Паролі не збігаються.");
  if (normLogin(password) === normLogin(login)) throw new Error("Пароль не має збігатися з логіном.");

  const hadSession = session;
  setSession({ owner, repo, branch, token, login: normLogin(login) }, false);
  try {
    log("Перевіряю токен…");
    const repoInfo = await checkRepoAccess();
    log(`Репозиторій знайдено: ${repoInfo.full_name}. Право запису перевіриться самим збереженням файлу доступу…`);

    const existing = await getJsonFile(ENC_PATH, null);
    if (existing.sha && !confirm("Доступ уже існує. Замінити логін, пароль і токен? Старий пароль одразу перестане працювати."))
      throw new Error("Налаштування скасовано, старий доступ не змінено.");

    log("Шифрую токен паролем автора…");
    const enc = await encryptAccess(login, password, { owner, repo, branch, token });
    await putJsonFile(ENC_PATH, enc, "admin: encrypted author access", existing.sha);
    setSession(session, true);
    $("#setupToken").value = ""; $("#setupPassword").value = ""; $("#setupPassword2").value = "";
    log(`🎉 Готово! Автор тепер входить за логіном «${normLogin(login)}» і своїм паролем — GitHub йому не потрібен.`);
    log("Передай логін і пароль дяді особисто. Сайт оновиться за 1–2 хвилини, після цього вхід запрацює і в нього.");
    toast("Доступ створено 🎉");
    loadProfileIntoForm();
  } catch (err) {
    if (!hadSession) setSession(null, false); else setSession(hadSession, false);
    throw err;
  }
}));

/* ---------- публікація ---------- */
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
  if (file.size > max) throw new Error(`Файл завеликий (${(file.size/1048576).toFixed(0)} МБ). Межа — 100 МБ, стисніть відео до 720p.`);
  if (file.size > 25 * 1024 * 1024)
    log(`⚠️ Файл ${(file.size/1048576).toFixed(0)} МБ — завантаження може зайняти хвилину. Не закривайте сторінку.`);
  const ext = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
  const stamp = new Date().toISOString().slice(0, 10);
  const rand = Math.random().toString(36).slice(2, 8);
  const path = `media/${folder}/${stamp}-${slugify(title || file.name)}-${rand}.${ext}`;
  log(`Завантажую файл → ${path} …`);
  await putFile(path, await fileToB64(file), `media: ${path}`);
  log("Файл завантажено ✅");
  return path;
}


/* ---------- сучасні форми: dropzone, превʼю, лічильники ---------- */
const fmtSize = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + " МБ"
  : n >= 1024 ? Math.round(n / 1024) + " КБ" : n + " Б";
const fmtDuration = (sec) => {
  if (!isFinite(sec)) return "";
  const m = Math.floor(sec / 60), s2 = Math.round(sec % 60);
  return ` · ${m}:${String(s2).padStart(2, "0")}`;
};

const MEDIA_UI = {
  postFile:   { zone: "#dropPost",   bar: "#postFileBar",   name: "#postFileName",   meta: "#postFileMeta",   icon: "#postFileIcon",   preview: "#postPreview" },
  storyFile:  { zone: "#dropStory",  bar: "#storyFileBar",  name: "#storyFileName",  meta: "#storyFileMeta",  icon: "#storyFileIcon",  preview: null },
  avatarFile: { zone: "#dropAvatar", bar: "#avatarFileBar", name: "#avatarFileName", meta: "#avatarFileMeta", icon: null,               preview: null }
};

function clearMedia(inputId) {
  const input = document.getElementById(inputId);
  if (input) { input.value = ""; input.dispatchEvent(new Event("change")); }
}

function renderMedia(inputId) {
  const ui = MEDIA_UI[inputId];
  const input = document.getElementById(inputId);
  const file = input.files[0] || null;
  const zone = $(ui.zone), bar = $(ui.bar);
  zone.classList.toggle("has-file", !!file);
  bar.classList.toggle("show", !!file);

  if (ui.preview) {
    const box = $(ui.preview);
    if (box.dataset.url) URL.revokeObjectURL(box.dataset.url);
    box.innerHTML = ""; box.style.display = "none"; delete box.dataset.url;
    if (file) {
      const url = URL.createObjectURL(file);
      box.dataset.url = url;
      box.innerHTML = file.type.startsWith("video/")
        ? `<video src="${url}" controls playsinline></video>`
        : `<img src="${url}" alt="">`;
      box.style.display = "block";
    }
  }
  if (inputId === "storyFile") renderStoryPhone(file);
  if (inputId === "avatarFile") renderAvatarPreview(file);
  if (inputId === "postFile") {
    const badge = $("#postTypeBadge");
    badge.textContent = !file ? "✍️ Текстовий пост"
      : file.type.startsWith("video/") ? "🎬 Відеопост" : "🖼️ Фотопост";
    badge.classList.toggle("has-media", !!file);
  }
  if (!file) return;

  $(ui.name).textContent = file.name;
  if (ui.icon) $(ui.icon).textContent = file.type.startsWith("video/") ? "🎬" : "🖼️";
  const meta = $(ui.meta);
  meta.textContent = fmtSize(file.size);
  const url = URL.createObjectURL(file);
  if (file.type.startsWith("image/")) {
    const img = new Image();
    img.onload = () => { meta.textContent = `${fmtSize(file.size)} · ${img.naturalWidth}×${img.naturalHeight}`; URL.revokeObjectURL(url); };
    img.src = url;
  } else if (file.type.startsWith("video/")) {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      meta.textContent = `${fmtSize(file.size)} · ${v.videoWidth}×${v.videoHeight}${fmtDuration(v.duration)}`;
      URL.revokeObjectURL(url);
    };
    v.src = url;
  }
  log(`Вибрано: ${file.name} (${fmtSize(file.size)})`);
}

function renderStoryPhone(file) {
  const screen = $("#storyPhoneScreen");
  screen.querySelectorAll("img,video").forEach(el => {
    if (el.dataset.url) URL.revokeObjectURL(el.dataset.url);
    el.remove();
  });
  $("#storyPhonePlaceholder").style.display = file ? "none" : "";
  if (!file) return;
  const url = URL.createObjectURL(file);
  const el = document.createElement(file.type.startsWith("video/") ? "video" : "img");
  el.src = url; el.dataset.url = url;
  if (el.tagName === "VIDEO") { el.muted = true; el.loop = true; el.playsInline = true; el.autoplay = true; }
  screen.prepend(el);
}

function renderAvatarPreview(file) {
  const box = $("#profilePreviewAvatar");
  if (!file) { box.innerHTML = "ОП"; return; }
  const url = URL.createObjectURL(file);
  box.innerHTML = `<img src="${url}" alt="">`;
}

function assignFile(inputId, file) {
  const input = document.getElementById(inputId);
  const dt = new DataTransfer();
  dt.items.add(file);
  input.files = dt.files;
  input.dispatchEvent(new Event("change"));
}

Object.keys(MEDIA_UI).forEach(inputId => {
  const input = document.getElementById(inputId);
  const zone = $(MEDIA_UI[inputId].zone);
  input.addEventListener("change", () => renderMedia(inputId));
  ["dragenter", "dragover"].forEach(ev => zone.addEventListener(ev, (e) => {
    e.preventDefault(); zone.classList.add("is-drag");
  }));
  ["dragleave", "drop"].forEach(ev => zone.addEventListener(ev, (e) => {
    e.preventDefault(); zone.classList.remove("is-drag");
  }));
  zone.addEventListener("drop", (e) => {
    const file = [...e.dataTransfer.files].find(f =>
      f.type.startsWith("image/") || (inputId !== "avatarFile" && f.type.startsWith("video/")));
    if (file) assignFile(inputId, file);
    else toast(inputId === "avatarFile" ? "Сюди можна тільки фото" : "Сюди можна фото або відео");
  });
  zone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); }
  });
});
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-clear-file]");
  if (btn) clearMedia(btn.dataset.clearFile);
});
// Вставка з буфера обміну (Ctrl+V) — у пост, якщо фокус не в текстовому полі з текстом
document.addEventListener("paste", (e) => {
  if (!session) return;
  const file = [...(e.clipboardData?.files || [])].find(f =>
    f.type.startsWith("image/") || f.type.startsWith("video/"));
  if (!file) return;
  if (e.clipboardData.getData("text")) return;
  const zone = document.activeElement?.closest?.(".dropzone");
  const target = zone?.querySelector("input[type=file]")?.id || "postFile";
  assignFile(target, file);
  toast("Файл вставлено з буфера 📋");
});

/* Лічильники, авто-висота, живі превʼю */
function refreshCounters() {
  $("#postTitleCount").textContent = `${$("#postTitle").value.length} / 120`;
  const n = $("#postCaption").value.length;
  $("#postCaptionCount").textContent = `${n} ${n === 1 ? "символ" : n >= 2 && n <= 4 ? "символи" : "символів"}`;
  $("#storyCaptionCount").textContent = `${$("#storyCaption").value.length} / 90`;
  $("#storyPhoneCaption").textContent = $("#storyCaption").value.trim();
}
["postTitle", "postCaption", "storyCaption"].forEach(id =>
  document.getElementById(id).addEventListener("input", refreshCounters));
document.querySelectorAll("textarea.auto-grow").forEach(ta => {
  const grow = () => { ta.style.height = "auto"; ta.style.height = Math.min(340, ta.scrollHeight) + "px"; };
  ta.addEventListener("input", grow); grow();
});

function updateProfilePreview() {
  const name = $("#profileName").value.trim() || "Олександр Поталов";
  $("#profilePreviewName").textContent = name;
  $("#profilePreviewUsername").textContent = "@" + ($("#profileUsername").value.trim().replace(/^@/, "") || "oleksandr.potalov");
  $("#profilePreviewBio").textContent = $("#profileBio").value.trim();
  if (!$("#avatarFile").files[0]) {
    $("#profilePreviewAvatar").textContent =
      name.split(/\s+/).slice(0, 2).map(x => x[0]).join("").toUpperCase() || "ОП";
  }
}
["profileName", "profileUsername", "profileBio"].forEach(id =>
  document.getElementById(id).addEventListener("input", updateProfilePreview));

/* Показати/сховати пароль, журнал, активний пункт меню */
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-toggle-password]");
  if (!btn) return;
  const input = document.getElementById(btn.dataset.togglePassword);
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  btn.textContent = show ? "🙈" : "👁️";
  btn.setAttribute("aria-label", show ? "Сховати пароль" : "Показати пароль");
  input.focus();
});
$("#clearLog").addEventListener("click", () => { $("#log").textContent = ""; });
const navLinks = [...document.querySelectorAll("[data-nav]")];
const navObserver = new IntersectionObserver((entries) => {
  entries.forEach(en => {
    if (en.isIntersecting)
      navLinks.forEach(a => a.classList.toggle("is-active", a.getAttribute("href") === "#" + en.target.id));
  });
}, { rootMargin: "-30% 0px -60% 0px" });
["access", "post", "story", "profile", "manage", "journal"].forEach(id => {
  const el = document.getElementById(id);
  if (el) navObserver.observe(el);
});
refreshCounters();
updateProfilePreview();

$("#publishPost").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  requireSession();
  const file = $("#postFile").files[0] || null;
  const title = $("#postTitle").value.trim();
  const caption = $("#postCaption").value.trim();
  if (!file && !title && !caption) throw new Error("Додайте фото/відео або напишіть текст поста.");
  const type = mediaKind(file);
  const media = file ? await uploadMedia(file, "posts", title || caption) : "";
  log("Додаю пост у стрічку…");
  const { sha, value } = await getJsonFile("data/posts.json", { posts: [] });
  value.posts = [{
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    type, title, caption, media,
    date: new Date().toISOString(),
    pinned: $("#postPinned").checked
  }, ...(value.posts || [])];
  await putJsonFile("data/posts.json", value, `post: ${title || caption.slice(0, 60) || type}`, sha);
  log("🎉 Пост опубліковано! Сайт оновиться за 1–2 хвилини — оновіть сторінку блогу.");
  toast("Пост опубліковано 🎉");
  clearMedia("postFile");
  $("#postTitle").value = ""; $("#postCaption").value = "";
  $("#postPinned").checked = false;
  refreshCounters();
}));

$("#publishStory").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  requireSession();
  const file = $("#storyFile").files[0] || null;
  const caption = $("#storyCaption").value.trim();
  if (!file && !caption) throw new Error("Додайте фото/відео або текст історії.");
  const type = mediaKind(file);
  const media = file ? await uploadMedia(file, "stories", caption) : "";
  const ttl = document.querySelector('input[name="storyTtl"]:checked')?.value || "24h";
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
  clearMedia("storyFile");
  $("#storyCaption").value = "";
  refreshCounters();
}));

async function loadProfileIntoForm() {
  try {
    const r = await fetch("data/profile.json?v=" + Date.now(), { cache: "no-store" });
    if (!r.ok) return;
    const p = await r.json();
    if (p.name) $("#profileName").value = p.name;
    if (p.username) $("#profileUsername").value = p.username;
    if (typeof p.bio === "string") $("#profileBio").value = p.bio;
    updateProfilePreview();
  } catch {}
}

$("#saveProfile").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  requireSession();
  const { sha, value } = await getJsonFile("data/profile.json", {});
  const avatarFile = $("#avatarFile").files[0] || null;
  const avatar = avatarFile ? await uploadMedia(avatarFile, "profile", "avatar") : (value.avatar || "");
  await putJsonFile("data/profile.json", {
    ...value,
    name: $("#profileName").value.trim() || "Олександр Поталов",
    username: $("#profileUsername").value.trim().replace(/^@/, "") || "oleksandr.potalov",
    bio: $("#profileBio").value.trim(),
    avatar
  }, "profile: update", sha);
  log("✅ Профіль збережено. Сайт оновиться за 1–2 хвилини.");
  toast("Профіль збережено ✅");
}));

async function loadManage() {
  requireSession();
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
      : `<span style="width:58px;height:58px;border-radius:12px;background:var(--surface-soft);display:grid;place-items:center;font-size:24px;flex:0 0 auto">✍️</span>`;
    return `<div class="manage-item">${media}
      <div class="grow"><strong>${esc(x.title || x.caption || "(без підпису)")}</strong>
      <small><span class="manage-badge">${kind === "posts" ? "Пост" : "Історія"}</span><span class="manage-badge">${x.type === "video" ? "🎬 Відео" : x.type === "photo" ? "🖼️ Фото" : "✍️ Текст"}</span>${new Date(x.date).toLocaleString("uk-UA")}</small></div>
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

/* ---------- старт ---------- */
try { localStorage.removeItem("op_blog_admin_v1"); } catch {} // старий спосіб із токеном у localStorage
try {
  const saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
  if (saved && saved.token) {
    setSession(saved, false);
    log(`Сесія активна: ви увійшли як «${saved.login || "автор"}». Кнопка «Вийти» — угорі.`);
    loadProfileIntoForm();
  } else {
    log("Вітаємо! Увійдіть за логіном і паролем угорі — і можна публікувати.");
  }
} catch {
  log("Вітаємо! Увійдіть за логіном і паролем угорі — і можна публікувати.");
}
