// "Dave AI" chat page. Talks to the ask-claude Supabase Edge Function, which holds the
// API keys (Claude, Google Gemini) and streams the reply back here. The AI can change the dashboard
// (calendar, notes) through tools on the server; those changes arrive here as "action" events.
// Conversations are saved (Supabase tables ai_chats / ai_messages) and listed on the left.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const OLD_KEY = "tbd-chat";            // chats from before saving was added (one chat, this device only)
const MODEL_KEY = "tbd-ai-model-v2";
export const MAX_ATTACH = 4;          // files per message
export const MAX_IMAGES_SENT = 24;    // pictures sent per request (screenshots + video frames)
const IMG_SIDE = 1568, FRAME_SIDE = 768;

export const MODELS = [
  ["claude-opus-5-5", "Claude Opus 5.5", "Smartest + web"],
  ["claude-sonnet-5-5", "Claude Sonnet 5.5", "Quicker + web"],
  ["gemini-flash", "Gemini Flash", "Free"],
  ["gemini-flash-lite", "Gemini Flash-Lite", "Free, fastest"],
  ["omniroute", "OmniRoute", "Your free-model gateway"],
];

const SUGGESTIONS = [
  ["Plan my content for next week and put it on my calendar", "calendar"],
  ["What's on my calendar this week?", "calendar"],
  ["📎 Attach a Short and ask: how do I make this better?", "attach"],
  ["Is the Pixel 11 Pro Fold worth it? Check the latest reviews", "search"],
  ["Write a pitch email to a brand for a review unit and save it to my notes", "note"],
  ["How are my numbers looking this month?", "numbers"],
];

function lsGet(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }

// --- tiny, safe Markdown -> HTML (escape first, then format) -------------------
function inline(s) {
  return s
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}
export function renderMarkdown(src) {
  const parts = String(src).split(/```[\w-]*\n?/);
  let html = "";
  parts.forEach((part, i) => {
    if (i % 2 === 1) { html += `<pre><code>${esc(part.replace(/\n$/, ""))}</code></pre>`; return; }
    const lines = esc(part).split("\n");
    let list = null, para = [];
    const flushPara = () => { if (para.length) { html += `<p>${inline(para.join("<br>"))}</p>`; para = []; } };
    const flushList = () => { if (list) { html += `<${list.tag}>${list.items.map((x) => `<li>${inline(x)}</li>`).join("")}</${list.tag}>`; list = null; } };
    for (const line of lines) {
      const ul = line.match(/^\s*[-*•]\s+(.*)/), ol = line.match(/^\s*\d+[.)]\s+(.*)/), hd = line.match(/^#{1,4}\s+(.*)/);
      if (ul || ol) {
        flushPara();
        const tag = ul ? "ul" : "ol";
        if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
        list.items.push((ul || ol)[1]);
      } else if (hd) { flushPara(); flushList(); html += `<h4>${inline(hd[1])}</h4>`; }
      else if (!line.trim()) { flushPara(); flushList(); }
      else { flushList(); para.push(line); }
    }
    flushPara(); flushList();
  });
  return html;
}

// --- attachments: screenshots and videos -----------------------------------------
// Pictures are shrunk and sent as JPEG/PNG. Videos become evenly spaced frames (the AI sees the
// frames, not the sound), labelled with their time so it can say "at 0:12, cut…".
export function frameTimes(duration, max = 12) {
  const d = Number(duration);
  if (!isFinite(d) || d <= 0) return [0];
  const n = Math.max(1, Math.min(max, Math.round(d / 2.5)));
  if (n === 1) return [Math.min(0.5, d / 2)];
  return Array.from({ length: n }, (_, i) => Math.round((0.15 + (i * (d - 0.4)) / (n - 1)) * 100) / 100).map((t) => Math.min(t, Math.max(0, d - 0.05)));
}
export const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

function toJpeg(source, w, h, side, quality = 0.85, type = "image/jpeg") {
  const k = Math.min(1, side / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext("2d");
  if (type === "image/jpeg") { g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); }
  g.drawImage(source, 0, 0, c.width, c.height);
  const url = c.toDataURL(type, quality);
  return { media_type: type, data: url.slice(url.indexOf(",") + 1), url };
}

async function readImage(file) {
  const bmp = await createImageBitmap(file);
  // Screenshots keep sharp text as PNG when they're small enough; photos become JPEG.
  const png = file.type === "image/png" && bmp.width * bmp.height <= 1600 * 1200;
  const img = toJpeg(bmp, bmp.width, bmp.height, IMG_SIDE, 0.88, png ? "image/png" : "image/jpeg");
  return { kind: "image", name: file.name || "screenshot.png", thumb: toJpeg(bmp, bmp.width, bmp.height, 160, 0.7).url, images: [{ media_type: img.media_type, data: img.data }], note: "" };
}

function readVideo(file) {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
    const fail = () => { URL.revokeObjectURL(url); reject(new Error(`Couldn't read ${file.name}. Try an MP4.`)); };
    v.onerror = fail;
    v.onloadedmetadata = async () => {
      try {
        const times = frameTimes(v.duration);
        const frames = [];
        for (const t of times) {
          await new Promise((ok, bad) => { const to = setTimeout(() => bad(new Error("seek")), 8000); v.onseeked = () => { clearTimeout(to); ok(); }; v.currentTime = t; });
          frames.push(toJpeg(v, v.videoWidth, v.videoHeight, FRAME_SIDE, 0.8));
        }
        URL.revokeObjectURL(url);
        const dur = Math.round(v.duration);
        resolve({
          kind: "video", name: file.name, thumb: frames[Math.min(1, frames.length - 1)].url, duration: dur,
          images: frames.map((f) => ({ media_type: f.media_type, data: f.data })),
          note: `[Video "${file.name}": ${dur}s, ${v.videoWidth}x${v.videoHeight}. Attached as ${frames.length} still frames at ${times.map(clock).join(", ")} (frames only, no sound).]`,
        });
      } catch { fail(); }
    };
  });
}

export async function readAttachment(file) {
  if (/^image\//.test(file.type)) return readImage(file);
  if (/^video\//.test(file.type)) return readVideo(file);
  throw new Error(`${file.name}: attach a photo, screenshot or video.`);
}

// --- streaming parser for the server's events ----------------------------------------
// Text arrives as content_block_delta events; "status" says what the AI is doing (searching,
// checking the calendar); "action" says what it changed.
export function parseSSE(buffer, onText, on = {}) {
  const events = buffer.split("\n\n");
  const rest = events.pop();
  for (const ev of events) {
    const data = ev.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
    if (!data) continue;
    let msg; try { msg = JSON.parse(data); } catch { continue; }
    if (msg.type === "content_block_delta" && msg.delta?.type === "text_delta") onText(msg.delta.text);
    if (msg.type === "status") on.status?.(msg.text, !!msg.sticky);
    if (msg.type === "action" && msg.action) on.action?.(msg.action);
    if (msg.type === "error") throw new Error(msg.error?.message || "The AI ran into an error.");
  }
  return rest;
}

// A chat's name: the first thing you asked, cut to a sensible length.
export function chatTitle(text, files = []) {
  const t = String(text || "").replace(/\s+/g, " ").trim();
  if (t) return t.length > 60 ? t.slice(0, 57).replace(/\s+\S*$/, "") + "…" : t;
  if (files.some((f) => f.kind === "video")) return "Video review";
  return files.length ? "Screenshot" : "New chat";
}

// Groups the chat list by how recent each chat is.
export function chatGroup(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Older";
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / 86400000);
  if (diff <= 0) return "Today";
  if (diff === 1) return "Yesterday";
  if (diff < 7) return "Previous 7 days";
  if (diff < 30) return "Previous 30 days";
  return "Older";
}

// Chats kept in this browser (the demo, or before the database table exists).
export function localChatDb() {
  const K = "tbd-ai-chats";
  const all = () => lsGet(K, []);
  const put = (v) => lsSet(K, v.slice(0, 60));
  const id = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));
  return {
    local: true,
    async list() { return all().map(({ messages, ...c }) => c).sort((a, b) => b.updated_at.localeCompare(a.updated_at)); },
    async messages(chatId) { return all().find((c) => c.id === chatId)?.messages ?? []; },
    async create({ title, model }) { const now = new Date().toISOString(); const c = { id: id(), title, model, created_at: now, updated_at: now, messages: [] }; put([c, ...all()]); const { messages, ...out } = c; return out; },
    async add(chatId, msg) { const v = all(); const c = v.find((x) => x.id === chatId); if (!c) return; c.messages.push({ ...msg, created_at: new Date().toISOString() }); c.updated_at = new Date().toISOString(); put(v); },
    async rename(chatId, title) { const v = all(); const c = v.find((x) => x.id === chatId); if (c) { c.title = title; put(v); } },
    async remove(chatId) { put(all().filter((c) => c.id !== chatId)); },
  };
}

const ACTION_ICON = { calendar: "📅", delete: "🗑️", note: "📝" };
const relTime = (iso) => {
  const d = new Date(iso), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

// --- the page --------------------------------------------------------------------
export function createChat({ root, demo, endpoint, getToken, getContext, toast, db = localChatDb(), onAction }) {
  let chats = [], chatId = null, messages = [], findText = "";
  let model = lsGet(MODEL_KEY, MODELS[0][0]);
  let controller = null, pending = [];

  root.innerHTML = `
    <div class="ai">
      <aside class="ai-side" id="ai-side" aria-label="Your chats">
        <button class="btn primary block" type="button" id="ai-new"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>New chat</button>
        <input type="search" id="ai-find" placeholder="Search chats" aria-label="Search chats">
        <nav class="ai-list" id="ai-list"></nav>
      </aside>
      <div class="ai-scrim" id="ai-scrim" hidden></div>
      <section class="ai-main">
        <header class="ai-head">
          <button class="icon-btn ai-menu" type="button" id="ai-menu" aria-label="Show your chats"><svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg></button>
          <h2 id="ai-title">New chat</h2>
          <button class="icon-btn" type="button" id="ai-new-2" aria-label="New chat" title="New chat"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button>
        </header>
        <div class="chat-log" id="chat-log" aria-live="polite"></div>
        <form class="chat-compose" id="chat-form">
          <div class="chat-attach-row" id="chat-attach" hidden></div>
          <textarea id="chat-input" rows="1" placeholder="Ask anything…" aria-label="Message Dave AI"></textarea>
          <div class="compose-row">
            <button class="chat-clip" type="button" id="chat-clip" aria-label="Attach a photo, screenshot or video" title="Attach"><svg viewBox="0 0 24 24"><path d="M21 11.5 12.6 20a5.2 5.2 0 0 1-7.4-7.4l8.5-8.5a3.5 3.5 0 0 1 4.9 4.9l-8.5 8.5a1.7 1.7 0 0 1-2.5-2.5l7.8-7.8"/></svg></button>
            <input type="file" id="chat-file" accept="image/*,video/*" multiple hidden>
            <label class="chat-model"><span class="sr-only">Model</span>
              <select id="chat-model">${MODELS.map(([id, name, note]) => `<option value="${id}">${name} · ${note}</option>`).join("")}</select>
            </label>
            <button class="chat-send" type="submit" id="chat-send" aria-label="Send"><svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button>
          </div>
        </form>
        <p class="chat-foot muted">Dave AI can make mistakes, so double-check anything important.</p>
      </section>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const log = $("#chat-log"), form = $("#chat-form"), input = $("#chat-input"), send = $("#chat-send"), sel = $("#chat-model");
  sel.value = MODELS.some((m) => m[0] === model) ? model : MODELS[0][0];
  sel.addEventListener("change", () => { model = sel.value; lsSet(MODEL_KEY, model); });

  // ---- chat list ----
  function drawList() {
    const q = findText.toLowerCase();
    const shown = chats.filter((c) => !q || c.title.toLowerCase().includes(q));
    if (!shown.length) { $("#ai-list").innerHTML = `<p class="muted small ai-none">${q ? "No chats match." : "Your chats will show up here."}</p>`; return; }
    let html = "", group = "";
    for (const c of shown) {
      const g = chatGroup(c.updated_at);
      if (g !== group) { group = g; html += `<p class="ai-group">${g}</p>`; }
      html += `<div class="ai-item ${c.id === chatId ? "on" : ""}" data-chat="${esc(c.id)}">
        <button type="button" class="ai-open" data-open-chat="${esc(c.id)}"><b>${esc(c.title)}</b><span>${esc(relTime(c.updated_at))}</span></button>
        <button type="button" class="ai-ic" data-rename="${esc(c.id)}" aria-label="Rename ${esc(c.title)}" title="Rename"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16v4z"/></svg></button>
        <button type="button" class="ai-ic del" data-del="${esc(c.id)}" aria-label="Delete ${esc(c.title)}" title="Delete"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button>
      </div>`;
    }
    $("#ai-list").innerHTML = html;
  }
  async function loadList() {
    try { chats = await db.list(); }
    catch (err) {
      if (!db.local) { toast?.("Chats couldn't load from the database, so they're saved on this device for now."); db = localChatDb(); chats = await db.list(); }
    }
    drawList();
  }
  async function openChat(id) {
    if (controller) controller.abort();
    chatId = id; messages = []; pending = []; drawTray();
    const c = chats.find((x) => x.id === id);
    $("#ai-title").textContent = c?.title || "Chat";
    drawList(); closeSide();
    log.innerHTML = `<div class="ai-loading"><span class="spin"></span></div>`;
    try {
      messages = (await db.messages(id)).map((m) => ({ role: m.role, content: m.content, files: m.files?.length ? m.files : undefined, actions: m.actions?.length ? m.actions : undefined }));
    } catch (err) { toast?.(err.message); }
    draw(); input.focus();
  }
  function newChat() {
    if (controller) controller.abort();
    chatId = null; messages = []; pending = []; drawTray();
    $("#ai-title").textContent = "New chat";
    drawList(); draw(); closeSide(); input.focus();
  }
  const openSide = () => { root.querySelector(".ai").classList.add("side-open"); $("#ai-scrim").hidden = false; };
  function closeSide() { root.querySelector(".ai").classList.remove("side-open"); $("#ai-scrim").hidden = true; }

  $("#ai-list").addEventListener("click", async (e) => {
    const open = e.target.closest("[data-open-chat]");
    if (open) return openChat(open.dataset.openChat);
    const ren = e.target.closest("[data-rename]");
    if (ren) {
      const c = chats.find((x) => x.id === ren.dataset.rename); if (!c) return;
      const item = ren.closest(".ai-item");
      item.innerHTML = `<input class="ai-rename" value="${esc(c.title)}" maxlength="120" aria-label="Chat name">`;
      const box = item.querySelector("input"); box.focus(); box.select();
      const done = async (save) => {
        const t = box.value.trim();
        if (save && t && t !== c.title) {
          c.title = t;
          if (c.id === chatId) $("#ai-title").textContent = t;
          try { await db.rename(c.id, t); } catch (err) { toast?.(err.message); }
        }
        drawList();
      };
      box.addEventListener("keydown", (ev) => { if (ev.key === "Enter") done(true); if (ev.key === "Escape") done(false); });
      box.addEventListener("blur", () => done(true), { once: true });
      return;
    }
    const del = e.target.closest("[data-del]");
    if (del) {
      // Two taps: the first asks, the second deletes.
      if (!del.classList.contains("confirm")) {
        del.classList.add("confirm"); del.innerHTML = "Delete?"; setTimeout(() => del.isConnected && drawList(), 3000); return;
      }
      const id = del.dataset.del;
      try { await db.remove(id); } catch (err) { toast?.(err.message); return; }
      chats = chats.filter((c) => c.id !== id);
      if (id === chatId) newChat(); else drawList();
      toast?.("Chat deleted");
    }
  });
  $("#ai-find").addEventListener("input", (e) => { findText = e.target.value.trim(); drawList(); });
  $("#ai-new").addEventListener("click", newChat);
  $("#ai-new-2").addEventListener("click", newChat);
  $("#ai-menu").addEventListener("click", openSide);
  $("#ai-scrim").addEventListener("click", closeSide);

  // ---- messages ----
  const attachHtml = (list) => list?.length ? `<div class="msg-files">${list.map((a) =>
    `<figure class="msg-file ${a.kind}"><img src="${a.thumb}" alt="">${a.kind === "video" ? `<figcaption>▶ ${clock(a.duration || 0)}</figcaption>` : ""}</figure>`).join("")}</div>` : "";
  const actionsHtml = (acts) => acts?.length ? `<div class="ai-acts">${acts.map((a) =>
    `<a class="ai-act" href="#${esc(a.view || "overview")}"><span aria-hidden="true">${ACTION_ICON[a.kind] || "✓"}</span><span><b>${esc(a.label)}</b>${a.detail ? `<span>${esc(a.detail)}</span>` : ""}</span></a>`).join("")}</div>` : "";
  const assistantInner = (m) => `${m.notice ? `<p class="ai-notice">${esc(m.notice)}</p>` : ""}${m.content ? renderMarkdown(m.content) : ""}${actionsHtml(m.actions)}${
    m.status ? `<p class="ai-status"><span class="spin"></span>${esc(m.status)}</p>` : !m.content && !m.actions?.length ? '<span class="typing"><i></i><i></i><i></i></span>' : ""}`;
  const bubble = (m, i) => `<div class="msg ${m.role}" data-i="${i}">${m.role === "assistant"
    ? `<div class="msg-avatar" aria-hidden="true"><span class="beacon-dot"></span></div><div class="msg-body">${assistantInner(m)}</div>${
      m.content && !m.live ? `<button type="button" class="msg-copy mi-morph" data-copy="${i}" aria-label="Copy this answer" title="Copy"><svg class="mi-a" viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg><svg class="mi-b" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>` : ""}`
    : `<div class="msg-body">${attachHtml(m.files)}${m.content ? esc(m.content).replace(/\n/g, "<br>") : ""}</div>`}</div>`;

  function draw() {
    if (!messages.length) {
      log.innerHTML = `<div class="chat-empty">
        <div class="chat-mark" aria-hidden="true"><span class="beacon-dot"></span></div>
        <h2>What can I help with, Dave?</h2>
        <p class="muted">I know your brand, see your dashboard numbers, can plan and add things to your calendar and notes, and search the web for the latest.</p>
        <div class="chat-suggest">${SUGGESTIONS.map(([s, k]) => `<button type="button" class="suggest" data-kind="${k}">${esc(s)}</button>`).join("")}</div>
      </div>`;
      log.querySelectorAll(".suggest").forEach((b) => b.addEventListener("click", () => {
        if (b.dataset.kind === "attach") { input.value = "How do I make this Short better? Hook, pacing, captions and cover."; autosize(); fileIn.click(); return; }
        input.value = b.textContent; submit();
      }));
      return;
    }
    log.innerHTML = `<div class="chat-thread">${messages.map(bubble).join("")}</div>`;
    log.scrollTop = log.scrollHeight;
  }
  log.addEventListener("click", async (e) => {
    const c = e.target.closest("[data-copy]");
    if (c) { try { await navigator.clipboard.writeText(messages[Number(c.dataset.copy)]?.content || ""); window.MI ? window.MI.morphOnce(c) : toast?.("Copied"); } catch { toast?.("Couldn't copy"); } }
  });

  function setBusy(busy) {
    send.classList.toggle("stop", busy);
    send.setAttribute("aria-label", busy ? "Stop" : "Send");
    send.innerHTML = busy ? '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
  }

  // ---- attachments ----
  const tray = $("#chat-attach"), fileIn = $("#chat-file");
  function drawTray() {
    tray.hidden = !pending.length;
    tray.innerHTML = pending.map((a, i) => `<div class="chip-file ${a.busy ? "busy" : ""}">${a.thumb ? `<img src="${a.thumb}" alt="">` : "<span class='spin'></span>"}
      <span>${esc(a.busy ? "Reading…" : a.kind === "video" ? `${clock(a.duration || 0)} · ${a.images.length} frames` : "Photo")}</span>
      <button type="button" data-rm="${i}" aria-label="Remove ${esc(a.name)}">×</button></div>`).join("");
  }
  async function addFiles(files) {
    for (const f of [...files]) {
      if (pending.length >= MAX_ATTACH) { toast?.(`Up to ${MAX_ATTACH} files per message.`); break; }
      const slot = { busy: true, name: f.name, kind: /^video/.test(f.type) ? "video" : "image" };
      pending.push(slot); drawTray();
      try { Object.assign(slot, await readAttachment(f), { busy: false }); }
      catch (err) { pending = pending.filter((x) => x !== slot); toast?.(err.message); }
      drawTray();
    }
  }
  $("#chat-clip").addEventListener("click", () => fileIn.click());
  fileIn.addEventListener("change", () => { addFiles(fileIn.files); fileIn.value = ""; });
  tray.addEventListener("click", (e) => { const b = e.target.closest("[data-rm]"); if (b) { pending.splice(Number(b.dataset.rm), 1); drawTray(); } });
  input.addEventListener("paste", (e) => { const files = [...(e.clipboardData?.files || [])]; if (files.length) { e.preventDefault(); addFiles(files); } });
  const main = root.querySelector(".ai-main");
  main.addEventListener("dragover", (e) => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); form.classList.add("drop"); } });
  main.addEventListener("dragleave", (e) => { if (!e.relatedTarget || !root.contains(e.relatedTarget)) form.classList.remove("drop"); });
  main.addEventListener("drop", (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); form.classList.remove("drop"); addFiles(e.dataTransfer.files); } });

  // What goes to the server: text plus pictures, newest pictures first if there are too many.
  // Earlier dashboard changes are mentioned so the AI remembers what it already did.
  function payload(list) {
    let budget = MAX_IMAGES_SENT;
    const out = [];
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      const msg = { role: m.role, content: m.content || "" };
      if (m.role === "assistant" && m.actions?.length) msg.content += `\n\n[Done in the dashboard: ${m.actions.map((a) => `${a.label}${a.detail ? `: ${a.detail}` : ""}`).join("; ")}]`;
      if (m.role === "user" && m.files?.length) {
        const notes = m.files.map((f) => f.note).filter(Boolean).join("\n");
        const imgs = (m.images || []).slice(0, Math.max(0, budget));
        budget -= imgs.length;
        if (imgs.length) msg.images = imgs;
        else msg.content = `[${m.files.length} attachment(s) from earlier, no longer available]\n` + msg.content;
        if (notes) msg.content = notes + (msg.content ? "\n\n" + msg.content : "");
        if (!msg.content.trim()) msg.content = "(see attachment)";
      }
      if (msg.content.trim() || msg.images) out.unshift(msg);
    }
    return out;
  }

  async function ensureChat(text, files) {
    if (chatId) return;
    const title = chatTitle(text, files);
    try {
      const c = await db.create({ title, model });
      chats.unshift(c); chatId = c.id;
    } catch (err) {
      toast?.("This chat couldn't be saved: " + err.message);
      chatId = "unsaved-" + Date.now();
    }
    $("#ai-title").textContent = title;
    drawList();
  }
  async function store(msg) {
    if (!chatId || chatId.startsWith("unsaved-")) return;
    try {
      await db.add(chatId, { role: msg.role, content: msg.content || "", files: (msg.files || []).map(({ kind, name, thumb, duration, note }) => ({ kind, name, thumb, duration, note })), actions: msg.actions || [] });
      const c = chats.find((x) => x.id === chatId);
      if (c) { c.updated_at = new Date().toISOString(); chats = [c, ...chats.filter((x) => x !== c)]; drawList(); }
    } catch (err) { toast?.("Couldn't save this message: " + err.message); }
  }

  async function submit() {
    if (controller) { controller.abort(); return; }
    if (pending.some((a) => a.busy)) { toast?.("Still reading your file…"); return; }
    const text = input.value.trim();
    if (!text && !pending.length) return;
    input.value = ""; autosize();
    const files = pending.map(({ kind, name, thumb, duration, note }) => ({ kind, name, thumb, duration, note }));
    const images = pending.flatMap((a) => a.images);
    pending = []; drawTray();
    await ensureChat(text, files);
    const mine = files.length ? { role: "user", content: text, files, images } : { role: "user", content: text };
    messages.push(mine);
    store(mine);
    const reply = { role: "assistant", content: "", actions: [], live: true };
    messages.push(reply);
    draw();
    const liveEl = () => log.querySelector(`.msg[data-i="${messages.length - 1}"] .msg-body`);
    let raf = false;
    const paint = () => {
      if (raf) return; raf = true;
      requestAnimationFrame(() => { raf = false; const el = liveEl(); if (el) el.innerHTML = assistantInner(reply); log.scrollTop = log.scrollHeight; });
    };

    if (demo) {
      reply.content = files.length
        ? `This is the demo, so I'm not connected yet, but I got your ${files.length === 1 ? files[0].kind : "files"}. Once you're signed in, I'll look at screenshots and video frames and tell you what to change.`
        : "This is the demo, so I'm not connected yet. Signed in, I answer with your real numbers, and I can add things to your calendar and notes.";
      reply.live = false; store(reply); draw(); return;
    }

    controller = new AbortController(); setBusy(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST", signal: controller.signal,
        headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, context: getContext(), messages: payload(messages.slice(0, -1)) }),
      });
      if (!res.ok || !res.body) {
        let err = `Something went wrong (${res.status}).`;
        try { err = (await res.json()).error || err; } catch {}
        if (res.status === 404) err = "The ask-claude function isn't deployed in Supabase yet.";
        throw new Error(err);
      }
      const reader = res.body.getReader(), dec = new TextDecoder();
      let buf = "";
      const on = {
        status: (t, sticky) => { if (sticky) reply.notice = t; else reply.status = t; paint(); },
        action: (a) => { reply.actions.push(a); reply.status = ""; paint(); onAction?.(a); },
      };
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf = parseSSE(buf + dec.decode(value, { stream: true }), (t) => { reply.content += t; reply.status = ""; }, on);
        paint();
      }
    } catch (err) {
      if (err.name !== "AbortError") { reply.content += (reply.content ? "\n\n" : "") + `⚠️ ${err.message}`; toast?.("Dave AI couldn't answer"); }
    } finally {
      controller = null; setBusy(false);
      reply.live = false; reply.status = "";
      if (!reply.content && !reply.actions.length) messages.pop();
      else store(reply);
      draw();
    }
  }

  function autosize() { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 200) + "px"; }
  input.addEventListener("input", autosize);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
  form.addEventListener("submit", (e) => { e.preventDefault(); submit(); });

  // The one chat kept on this device before saving existed becomes a saved chat, once.
  async function importOld() {
    const old = lsGet(OLD_KEY, []);
    if (!Array.isArray(old) || !old.length) return;
    try {
      const firstUser = old.find((m) => m.role === "user");
      const c = await db.create({ title: chatTitle(firstUser?.content, firstUser?.files) || "Earlier chat", model });
      for (const m of old) await db.add(c.id, { role: m.role, content: m.content || "", files: m.files || [], actions: [] });
      localStorage.removeItem(OLD_KEY);
    } catch { /* try again next time */ }
  }

  draw();
  (async () => { if (!demo) await importOld(); await loadList(); })();
  return { focus: () => input.focus(), reload: loadList };
}
