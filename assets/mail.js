// Mail: read, reply to and send email from your Resend inboxes, right inside the dashboard.
// Talks only to the "mail" Edge Function, which holds the Resend key. Email bodies are shown in a
// sandboxed frame with scripts off, so nothing in an email can run code in the dashboard.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const FOLDERS = [["inbox", "Inbox"], ["sent", "Sent"], ["archive", "Archive"], ["spam", "Spam"], ["trash", "Trash"]];

// "Ada Lovelace <ada@x.com>" -> { name: "Ada Lovelace", email: "ada@x.com" }
export function parseAddress(raw) {
  const s = String(raw ?? "").trim();
  const m = s.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  if (m) return { name: m[1].trim() || m[2].trim(), email: m[2].trim() };
  return { name: s.split("@")[0] || s, email: s };
}
const firstOf = (v) => (Array.isArray(v) ? v[0] : v);

// Short time for the list: "3:41 PM" today, "Dec 7" this year, "Dec 7, 2025" before that.
export function formatWhen(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const opts = { month: "short", day: "numeric" };
  if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
  return d.toLocaleDateString("en-US", opts);
}

// Several inboxes' threads as one list, newest first, each remembering its inbox.
export function mergeThreads(lists) {
  return lists.flatMap(({ inbox, threads }) => (threads ?? []).map((t) => ({ ...t, _inbox: inbox })))
    .sort((a, b) => String(b.received_at || "").localeCompare(String(a.received_at || "")));
}

// The page inside the sandboxed frame: the email's own HTML, or its text, with links opening in a new tab.
export function emailDoc(email) {
  const csp = "default-src 'none'; img-src https: http: data: cid:; style-src 'unsafe-inline'; font-src https: data:";
  const body = email?.html
    ? String(email.html)
    : `<pre style="white-space:pre-wrap;word-break:break-word;font:15px/1.55 Arial,Helvetica,sans-serif;margin:0">${esc(email?.text || "(No message)")}</pre>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">
<base target="_blank"><style>html,body{margin:0;padding:0;background:#fff;color:#1a1a1a;font:15px/1.55 Arial,Helvetica,sans-serif;overflow-wrap:anywhere}
body{padding:16px 18px}img{max-width:100%;height:auto}table{max-width:100%}</style></head><body>${body}</body></html>`;
}

const DEMO = (() => {
  const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
  const inboxes = [
    { id: "demo-dave", name: "Dave", email_address: "dave@techbydave.com", unread: 2 },
    { id: "demo-hello", name: "WebCreator", email_address: "hello@techbydave.com", unread: 1 },
  ];
  const threads = {
    "demo-dave": [
      { id: "t1", subject: "Website", from: "Rosemond Owusu Nyarko <rose@example.com>", to: ["dave@techbydave.com"], read: false, email_count: 1, has_attachment: false, received_at: ago(42), folder: "inbox" },
      { id: "t2", subject: "Review unit: DJI Mic Mini 2", from: "SmallRig Partnerships <partners@example.com>", to: ["dave@techbydave.com"], read: false, email_count: 3, has_attachment: true, received_at: ago(300), folder: "inbox" },
      { id: "t3", subject: "Your invoice RON-001", from: "dave@techbydave.com", to: ["rose@example.com"], read: true, email_count: 1, has_attachment: true, received_at: ago(2000), folder: "inbox" },
    ],
    "demo-hello": [
      { id: "t4", subject: "Booking website for my barbershop?", from: "Marcus Bell <marcus@example.com>", to: ["hello@techbydave.com"], read: false, email_count: 1, has_attachment: false, received_at: ago(95), folder: "inbox" },
    ],
  };
  const emails = {
    t1: [{ id: "e1", direction: "inbound", from: "Rosemond Owusu Nyarko <rose@example.com>", to: ["dave@techbydave.com"], subject: "Website", received_at: ago(42), text: "Hi Davis,\n\nGood morning, thank you for doing the website. I would like to talk to you. Please send me your number and let me know the best time to connect.\n\nThank you\nAunty Rose" }],
    t2: [
      { id: "e2", direction: "inbound", from: "SmallRig Partnerships <partners@example.com>", to: ["dave@techbydave.com"], subject: "Review unit: DJI Mic Mini 2", received_at: ago(2900), html: "<p>Hi Dave,</p><p>Thanks for the unboxing video! Would you like to review our new phone cage next?</p><p>Best,<br>Lena</p>" },
      { id: "e3", direction: "outbound", from: "Dave <dave@techbydave.com>", to: ["partners@example.com"], subject: "Re: Review unit: DJI Mic Mini 2", received_at: ago(1400), text: "Hi Lena,\n\nYes, I'd love to. Send it over and I'll have a verdict video up within two weeks.\n\nDave" },
      { id: "e4", direction: "inbound", from: "SmallRig Partnerships <partners@example.com>", to: ["dave@techbydave.com"], subject: "Re: Review unit: DJI Mic Mini 2", received_at: ago(300), html: "<p>Perfect. It ships Monday. Tracking attached.</p><p>Lena</p>" },
    ],
    t3: [{ id: "e5", direction: "outbound", from: "Dave <dave@techbydave.com>", to: ["rose@example.com"], subject: "Your invoice RON-001", received_at: ago(2000), text: "Hi Aunty Rose,\n\nYour invoice is attached.\n\nDave" }],
    t4: [{ id: "e6", direction: "inbound", from: "Marcus Bell <marcus@example.com>", to: ["hello@techbydave.com"], subject: "Booking website for my barbershop?", received_at: ago(95), text: "Hey, saw your LinkedIn post. How much for a site where clients can book cuts online?\n\nMarcus" }],
  };
  return { inboxes, threads, emails };
})();

export function createMail({ root, demo, endpoint, getToken, toast, onUnread }) {
  const st = { inboxes: [], inbox: "all", folder: "inbox", query: "", unreadOnly: false, threads: [], pages: {}, current: null, loading: false, error: "" };
  let pollT = null, listReq = 0;

  root.innerHTML = `
    <div class="mail">
      <div class="mail-bar">
        <div class="mail-inboxes" id="mail-inboxes" role="tablist" aria-label="Inboxes"></div>
        <div class="mail-tools">
          <input type="search" id="mail-q" placeholder="Search mail" aria-label="Search mail">
          <button class="icon-btn" type="button" id="mail-refresh" aria-label="Refresh" title="Refresh"><svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg></button>
          <button class="btn primary" type="button" id="mail-compose"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Write</button>
        </div>
      </div>
      <div class="mail-folders seg" role="radiogroup" aria-label="Folder" id="mail-folders">
        ${FOLDERS.map(([k, l]) => `<button type="button" role="radio" data-folder="${k}" aria-checked="${k === "inbox"}">${l}</button>`).join("")}
        <button type="button" class="mail-unread-toggle" id="mail-unread" aria-pressed="false">Unread</button>
      </div>
      <div class="mail-main" id="mail-main">
        <aside class="panel mail-list" aria-label="Conversations"><div id="mail-items" class="mail-items"></div><div id="mail-more"></div></aside>
        <article class="panel mail-read" id="mail-read" aria-live="polite"></article>
      </div>
    </div>
    <dialog class="sheet mail-sheet" id="mail-sheet" aria-labelledby="mail-sheet-title">
      <form method="dialog" id="mail-form" class="mail-form">
        <div class="sheet-head"><h2 id="mail-sheet-title">New email</h2><button class="icon-btn" type="button" id="mail-sheet-close" aria-label="Close"><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>
        <label>From<select id="mf-from"></select></label>
        <label>To<input id="mf-to" type="text" inputmode="email" autocomplete="off" placeholder="name@example.com, another@example.com" required></label>
        <label>Cc <span class="muted small">(optional)</span><input id="mf-cc" type="text" inputmode="email" autocomplete="off"></label>
        <label>Subject<input id="mf-subject" type="text" maxlength="900" required></label>
        <label>Message<textarea id="mf-text" rows="10" required></textarea></label>
        <p class="form-msg" id="mf-msg" role="alert"></p>
        <div class="mail-form-actions"><span class="muted small">Ctrl + Enter to send</span><button class="btn primary" type="submit" id="mf-send">Send</button></div>
      </form>
    </dialog>`;
  const $ = (s) => root.querySelector(s);

  // Reads that hit Resend's rate limit (429) are tried again after a short wait.
  const READS = new Set(["inboxes", "threads", "thread"]);
  async function call(action, payload = {}, tries = 2) {
    if (demo) return demoCall(action, payload);
    const token = await getToken();
    const r = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ action, ...payload }),
    });
    const data = await r.json().catch(() => ({}));
    if (r.status === 429 && tries > 0 && READS.has(action)) {
      await new Promise((res) => setTimeout(res, 1500 * (3 - tries)));
      return call(action, payload, tries - 1);
    }
    if (!r.ok) { const e = new Error(data.error || `Mail error ${r.status}`); e.setup = !!data.setup; throw e; }
    return data;
  }

  // Threads already opened, so going back to one costs no calls. Cleared on refresh and after a reply.
  const threadCache = new Map();
  async function demoCall(action, p) {
    await new Promise((res) => setTimeout(res, 120));
    if (action === "inboxes") return { inboxes: DEMO.inboxes };
    if (action === "threads") {
      const mine = DEMO.inboxes.find((i) => i.id === p.inbox)?.email_address;
      let list = (DEMO.threads[p.inbox] || []).filter((t) => (p.folder === "inbox" ? true : p.folder === "sent" ? String(t.from).includes(mine) : false));
      if (p.query) list = list.filter((t) => `${t.subject} ${t.from}`.toLowerCase().includes(p.query.toLowerCase()));
      if (p.unread) list = list.filter((t) => !t.read);
      return { threads: list, has_more: false };
    }
    if (action === "thread") return { thread: Object.values(DEMO.threads).flat().find((t) => t.id === p.thread), emails: DEMO.emails[p.thread] || [] };
    if (action === "update") return { ok: true };
    throw new Error("This is the demo, so nothing was sent.");
  }

  const inboxById = (id) => st.inboxes.find((i) => i.id === id);
  const inboxLabel = (i) => i?.name || i?.email_address || "Inbox";

  function reportUnread() {
    onUnread?.(st.inboxes.reduce((n, i) => n + (Number(i.unread) || 0), 0));
  }

  async function loadInboxes() {
    const { inboxes } = await call("inboxes");
    st.inboxes = inboxes;
    if (st.inbox !== "all" && !inboxById(st.inbox)) st.inbox = "all";
    drawInboxes(); reportUnread();
  }

  function drawInboxes() {
    const chip = (id, label, unread, sub) => `<button type="button" role="tab" class="mail-chip" data-inbox="${esc(id)}" aria-selected="${st.inbox === id}"${sub ? ` title="${esc(sub)}"` : ""}>
      ${esc(label)}${unread ? `<b class="mail-count">${unread > 99 ? "99+" : unread}</b>` : ""}</button>`;
    const total = st.inboxes.reduce((n, i) => n + (Number(i.unread) || 0), 0);
    $("#mail-inboxes").innerHTML = (st.inboxes.length > 1 ? chip("all", "All inboxes", total) : "") +
      st.inboxes.map((i) => chip(i.id, inboxLabel(i), Number(i.unread) || 0, i.email_address)).join("");
    if (st.inboxes.length === 1 && st.inbox === "all") st.inbox = st.inboxes[0].id;
  }

  async function loadThreads({ more = false } = {}) {
    const req = ++listReq;
    st.loading = true; st.error = "";
    if (!more) { st.threads = []; st.pages = {}; drawList(); }
    const targets = st.inbox === "all" ? st.inboxes.map((i) => i.id) : [st.inbox];
    try {
      const lists = await Promise.all(targets.filter((id) => !more || st.pages[id]?.has_more).map(async (id) => {
        const after = more ? st.pages[id]?.last : undefined;
        const r = await call("threads", { inbox: id, folder: st.folder, query: st.query || undefined, unread: st.unreadOnly || undefined, after, limit: 25 });
        st.pages[id] = { has_more: r.has_more, last: r.threads.at(-1)?.id ?? after };
        return { inbox: id, threads: r.threads };
      }));
      if (req !== listReq) return;
      const key = (t) => t._inbox + "/" + t.id, merged = mergeThreads(lists);
      if (more) { const seen = new Set(st.threads.map(key)); st.threads = [...st.threads, ...merged.filter((t) => !seen.has(key(t)))]; }
      else st.threads = merged;
    } catch (err) {
      if (req !== listReq) return;
      st.error = err.message; st.setup = err.setup;
    } finally {
      if (req === listReq) { st.loading = false; drawList(); }
    }
  }

  function drawList() {
    const items = $("#mail-items");
    if (st.error) {
      items.innerHTML = `<div class="mail-empty"><b>${st.setup ? "Mail isn't connected yet" : "Couldn't load mail"}</b><p class="muted small">${esc(st.error)}</p></div>`;
      $("#mail-more").innerHTML = ""; return;
    }
    if (!st.threads.length) {
      items.innerHTML = st.loading ? `<div class="mail-skel"></div><div class="mail-skel"></div><div class="mail-skel"></div>`
        : `<div class="mail-empty"><b>${st.query ? "Nothing matches that search" : st.unreadOnly ? "You're all caught up" : "Nothing here"}</b><p class="muted small">${st.query ? "Try different words." : "New mail shows up here."}</p></div>`;
      $("#mail-more").innerHTML = ""; return;
    }
    const showInbox = st.inbox === "all" && st.inboxes.length > 1;
    items.innerHTML = st.threads.map((t) => {
      const outbound = st.folder === "sent";
      const who = outbound ? `To: ${parseAddress(firstOf(t.to)).name}` : parseAddress(t.from).name;
      const on = st.current && st.current.id === t.id && st.current._inbox === t._inbox;
      return `<button type="button" class="mail-row ${t.read ? "" : "unread"} ${on ? "on" : ""}" data-thread="${esc(t.id)}" data-inbox="${esc(t._inbox)}">
        <span class="mail-row-top"><span class="mail-from">${t.read ? "" : '<i class="mail-dot" aria-label="Unread"></i>'}${esc(who)}${t.email_count > 1 ? ` <span class="mail-n">${t.email_count}</span>` : ""}</span>
          <span class="mail-when">${esc(formatWhen(t.received_at))}</span></span>
        <span class="mail-subj">${t.has_attachment ? '<svg class="mail-clip" viewBox="0 0 24 24" aria-label="Has attachment"><path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7"/></svg>' : ""}${esc(t.subject || "(No subject)")}</span>
        ${showInbox ? `<span class="mail-tag">${esc(inboxLabel(inboxById(t._inbox)))}</span>` : ""}
      </button>`;
    }).join("");
    const more = Object.values(st.pages).some((p) => p?.has_more);
    $("#mail-more").innerHTML = more ? `<button class="btn sm block" type="button" id="mail-load-more" ${st.loading ? "disabled" : ""}>${st.loading ? "Loading…" : "Load older"}</button>` : "";
  }

  async function openThread(inbox, threadId) {
    const t = st.threads.find((x) => x.id === threadId && x._inbox === inbox) || { id: threadId, _inbox: inbox };
    st.current = { ...t, emails: null };
    root.querySelector(".mail").classList.add("has-thread");
    drawList(); drawRead();
    if (matchMedia("(max-width: 860px)").matches) $("#mail-read").scrollIntoView({ block: "start" });
    try {
      const ck = inbox + "/" + threadId + "/" + (t.email_count ?? "");
      let r = threadCache.get(ck);
      if (!r) { r = await call("thread", { inbox, thread: threadId }); threadCache.set(ck, r); }
      if (st.current?.id !== threadId) return;
      st.current = { ...st.current, ...r.thread, _inbox: inbox, emails: r.emails };
      drawRead();
      if (t.read === false) markRead(t, true);
    } catch (err) {
      if (st.current?.id !== threadId) return;
      $("#mail-read").innerHTML = `<div class="mail-empty"><b>Couldn't open this email</b><p class="muted small">${esc(err.message)}</p></div>`;
    }
  }

  async function markRead(t, read) {
    t.read = read;
    const ib = inboxById(t._inbox);
    if (ib) { ib.unread = Math.max(0, (Number(ib.unread) || 0) + (read ? -1 : 1)); drawInboxes(); reportUnread(); }
    drawList();
    try { await call("update", { inbox: t._inbox, thread: t.id, read }); }
    catch (err) { toast?.(err.message); }
  }

  function drawRead() {
    const box = $("#mail-read"), c = st.current;
    if (!c) {
      box.innerHTML = `<div class="mail-empty mail-pick"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg><b>Pick a conversation</b><p class="muted small">Or tap Write to start a new email.</p></div>`;
      return;
    }
    const inFolder = st.folder;
    const moves = [
      inFolder !== "inbox" && inFolder !== "sent" ? ["inbox", "Move to Inbox"] : null,
      inFolder === "inbox" ? ["archive", "Archive"] : null,
      inFolder !== "trash" ? ["trash", "Delete"] : null,
      inFolder === "inbox" ? ["spam", "Spam"] : null,
    ].filter(Boolean);
    box.innerHTML = `
      <div class="mail-read-head">
        <button class="btn sm mail-back" type="button" id="mail-back"><svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>Back</button>
        <h2>${esc(c.subject || "(No subject)")}</h2>
        <div class="mail-acts">
          ${moves.map(([f, l]) => `<button class="btn sm" type="button" data-move="${f}">${l}</button>`).join("")}
          <button class="btn sm" type="button" id="mail-unread-btn">Mark unread</button>
        </div>
        ${st.inboxes.length > 1 ? `<p class="muted small">In ${esc(inboxLabel(inboxById(c._inbox)))} · ${esc(inboxById(c._inbox)?.email_address || "")}</p>` : ""}
      </div>
      <div class="mail-msgs" id="mail-msgs">${c.emails ? "" : `<div class="mail-skel tall"></div>`}</div>
      ${c.emails?.length ? `
      <form class="mail-reply" id="mail-reply">
        <div class="mail-reply-mode seg" role="radiogroup" aria-label="Reply type">
          <button type="button" role="radio" data-mode="reply" aria-checked="true">Reply</button>
          <button type="button" role="radio" data-mode="all" aria-checked="false">Reply all</button>
          <button type="button" role="radio" data-mode="forward" aria-checked="false">Forward</button>
        </div>
        <input id="mr-to" type="text" inputmode="email" placeholder="Forward to: name@example.com" hidden>
        <textarea id="mr-text" rows="4" placeholder="Write your reply…" aria-label="Your reply"></textarea>
        <div class="mail-reply-foot"><span class="muted small" id="mr-hint">Replying to ${esc(parseAddress(lastInbound(c)?.from || c.emails.at(-1).from).name)} · Ctrl + Enter to send</span>
          <button class="btn primary" type="submit" id="mr-send">Send</button></div>
      </form>` : ""}`;
    if (!c.emails) return;
    const msgs = $("#mail-msgs");
    c.emails.forEach((e, i) => {
      const last = i === c.emails.length - 1;
      const f = parseAddress(e.from);
      const det = document.createElement("details");
      det.className = "mail-msg"; det.open = last || c.emails.length <= 2;
      det.innerHTML = `<summary><span class="mail-av" aria-hidden="true">${esc((f.name || "?").trim().charAt(0).toUpperCase())}</span>
        <span class="mail-msg-who"><b>${esc(f.name)}</b> <span class="muted small">&lt;${esc(f.email)}&gt;</span>
        <span class="muted small mail-msg-to">to ${esc((e.to || []).map((a) => parseAddress(a).name).join(", "))}${e.cc?.length ? `, cc ${esc(e.cc.map((a) => parseAddress(a).name).join(", "))}` : ""}</span></span>
        <span class="muted small mail-msg-when">${esc(new Date(e.received_at || e.created_at || Date.now()).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }))}</span></summary>
        ${e.attachments?.length ? `<p class="mail-atts">${e.attachments.map((a) => `<span class="mail-att"><svg viewBox="0 0 24 24"><path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7"/></svg>${esc(a.filename || "attachment")}</span>`).join("")}</p>` : ""}`;
      const frame = document.createElement("iframe");
      frame.className = "mail-frame"; frame.title = `Email from ${f.name}`;
      frame.setAttribute("sandbox", "allow-same-origin allow-popups allow-popups-to-escape-sandbox");
      frame.setAttribute("referrerpolicy", "no-referrer");
      frame.srcdoc = emailDoc(e);
      frame.addEventListener("load", () => fit(frame));
      det.appendChild(frame);
      det.addEventListener("toggle", () => det.open && fit(frame));
      msgs.appendChild(det);
    });
    msgs.lastElementChild?.scrollIntoView({ block: "nearest" });
  }
  const lastInbound = (c) => [...(c.emails || [])].reverse().find((e) => e.direction !== "outbound");
  function fit(frame) {
    try { const d = frame.contentDocument; if (d?.body) frame.style.height = Math.min(Math.max(Math.ceil(d.body.getBoundingClientRect().height), 60), 4000) + "px"; } catch { /* sizing is best effort */ }
  }

  let replyMode = "reply";
  async function sendReply() {
    const c = st.current; if (!c?.emails?.length) return;
    const text = $("#mr-text").value;
    const target = replyMode === "forward" ? c.emails.at(-1) : (lastInbound(c) || c.emails.at(-1));
    const btn = $("#mr-send"); btn.disabled = true; btn.textContent = "Sending…";
    try {
      if (replyMode === "forward") {
        await call("forward", { inbox: c._inbox, thread: c.id, email: target.id, to: $("#mr-to").value, text, idem: `fwd/${target.id}/${hash(text + $("#mr-to").value)}` });
      } else {
        await call("reply", { inbox: c._inbox, thread: c.id, email: target.id, text, reply_all: replyMode === "all", idem: `reply/${target.id}/${hash(text)}` });
      }
      toast?.(replyMode === "forward" ? "Forwarded" : "Reply sent");
      threadCache.clear();
      await openThread(c._inbox, c.id);
    } catch (err) { toast?.(err.message); btn.disabled = false; btn.textContent = "Send"; }
  }
  const hash = (s) => { let h = 5381; for (const ch of String(s)) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0; return h.toString(36); };

  async function move(folder) {
    const c = st.current; if (!c) return;
    try {
      await call("update", { inbox: c._inbox, thread: c.id, folder });
      toast?.(folder === "archive" ? "Archived" : folder === "trash" ? "Moved to Trash" : folder === "spam" ? "Marked as spam" : "Moved to Inbox");
      st.threads = st.threads.filter((t) => !(t.id === c.id && t._inbox === c._inbox));
      loadInboxes().catch(() => {});
      closeThread();
    } catch (err) { toast?.(err.message); }
  }
  function closeThread() {
    st.current = null; root.querySelector(".mail").classList.remove("has-thread"); drawList(); drawRead();
  }

  // Compose
  function openCompose() {
    if (!st.inboxes.length) return toast?.(st.error || "No inboxes yet.");
    const from = $("#mf-from");
    from.innerHTML = st.inboxes.map((i) => `<option value="${esc(i.id)}">${esc(i.name ? `${i.name} <${i.email_address}>` : i.email_address)}</option>`).join("");
    from.value = st.inbox !== "all" ? st.inbox : st.inboxes[0].id;
    $("#mf-msg").textContent = "";
    $("#mail-sheet").showModal(); $("#mf-to").focus();
  }
  async function sendNew() {
    const btn = $("#mf-send"), msg = $("#mf-msg");
    const p = { inbox: $("#mf-from").value, to: $("#mf-to").value, cc: $("#mf-cc").value, subject: $("#mf-subject").value, text: $("#mf-text").value };
    if (!p.to.trim() || !p.subject.trim() || !p.text.trim()) { msg.textContent = "Add who it's to, a subject and a message."; return; }
    btn.disabled = true; btn.textContent = "Sending…"; msg.textContent = "";
    try {
      await call("send", { ...p, idem: `new/${hash(JSON.stringify(p))}` });
      $("#mail-form").reset(); $("#mail-sheet").close(); toast?.("Sent");
      if (st.folder === "sent") loadThreads();
    } catch (err) { msg.textContent = err.message; }
    finally { btn.disabled = false; btn.textContent = "Send"; }
  }

  // Events
  root.addEventListener("click", (ev) => {
    const el = ev.target.closest("button"); if (!el || !root.contains(el)) return;
    if (el.dataset.inbox && el.classList.contains("mail-chip")) { st.inbox = el.dataset.inbox; st.current = null; drawInboxes(); drawRead(); root.querySelector(".mail").classList.remove("has-thread"); loadThreads(); return; }
    if (el.dataset.folder) {
      st.folder = el.dataset.folder; st.current = null;
      root.querySelectorAll("[data-folder]").forEach((b) => b.setAttribute("aria-checked", String(b === el)));
      root.querySelector(".mail").classList.remove("has-thread"); drawRead(); loadThreads(); return;
    }
    if (el.id === "mail-unread") { st.unreadOnly = !st.unreadOnly; el.setAttribute("aria-pressed", String(st.unreadOnly)); loadThreads(); return; }
    if (el.dataset.thread) return openThread(el.dataset.inbox, el.dataset.thread);
    if (el.id === "mail-load-more") return loadThreads({ more: true });
    if (el.id === "mail-refresh") return refresh();
    if (el.id === "mail-compose") return openCompose();
    if (el.id === "mail-sheet-close") return $("#mail-sheet").close();
    if (el.id === "mail-back") return closeThread();
    if (el.dataset.move) return move(el.dataset.move);
    if (el.id === "mail-unread-btn" && st.current) { const t = st.threads.find((x) => x.id === st.current.id && x._inbox === st.current._inbox) || st.current; markRead(t, false); return closeThread(); }
    if (el.dataset.mode) {
      replyMode = el.dataset.mode;
      root.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-checked", String(b === el)));
      const fwd = replyMode === "forward";
      $("#mr-to").hidden = !fwd;
      $("#mr-text").placeholder = fwd ? "Add a note (optional)" : "Write your reply…";
      $("#mr-hint").textContent = fwd ? "Forwards the latest email with its attachments" : replyMode === "all" ? "Replies to everyone on the email · Ctrl + Enter to send" : `Replying to ${parseAddress(lastInbound(st.current)?.from || "").name} · Ctrl + Enter to send`;
      (fwd ? $("#mr-to") : $("#mr-text")).focus();
    }
  });
  root.addEventListener("submit", (ev) => {
    if (ev.target.id === "mail-reply") { ev.preventDefault(); if ($("#mr-text").value.trim() || replyMode === "forward") sendReply(); }
    if (ev.target.id === "mail-form") { ev.preventDefault(); sendNew(); }
  });
  root.addEventListener("keydown", (ev) => {
    if (ev.key !== "Enter" || !(ev.ctrlKey || ev.metaKey)) return;
    if (ev.target.id === "mr-text" || ev.target.id === "mr-to") { ev.preventDefault(); $("#mail-reply").requestSubmit(); }
    if (ev.target.closest?.("#mail-form")) { ev.preventDefault(); $("#mail-form").requestSubmit(); }
  });
  let qT; $("#mail-q").addEventListener("input", () => { clearTimeout(qT); qT = setTimeout(() => { st.query = $("#mail-q").value.trim(); st.current = null; drawRead(); loadThreads(); }, 350); });

  async function refresh() {
    threadCache.clear();
    try { await loadInboxes(); await loadThreads(); }
    catch (err) { st.error = err.message; st.setup = err.setup; drawInboxes(); drawList(); }
  }
  function startPolling() {
    clearInterval(pollT);
    pollT = setInterval(() => {
      if (document.hidden || root.closest("[hidden]") || $("#mail-sheet").open || $("#mr-text")?.value) return;
      loadInboxes().then(() => { if (!st.current && !st.loading) loadThreads(); }).catch(() => {});
    }, 60000);
  }

  drawRead(); refresh(); startPolling();
  return { refresh, stop: () => clearInterval(pollT) };
}

// Unread count for the sidebar badge, without opening the Mail page.
export async function fetchUnread({ demo, endpoint, getToken }) {
  if (demo) return DEMO.inboxes.reduce((n, i) => n + i.unread, 0);
  const token = await getToken();
  const r = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ action: "inboxes" }) });
  if (!r.ok) return null;
  const { inboxes } = await r.json();
  return (inboxes || []).reduce((n, i) => n + (Number(i.unread) || 0), 0);
}
