// HQ: the phone app for TechByDave + Brass Awning. Mail (both Resend accounts), calendar and website visits.
// Talks to the "hub" Edge Function with your dashboard sign-in. Add ?demo to the address to try it with sample data.
const cfg = window.DASH_CONFIG || {};
const DEMO = new URLSearchParams(location.search).has("demo");
const HUB = `${String(cfg.supabaseUrl || "").replace(/\/$/, "")}/functions/v1/hub`;
const TZ = "America/Toronto";
const BRAND = { tbd: "TechByDave", ba: "Brass Awning" };
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
let db = null;

const st = { v: "today", home: null, mailFilter: "all", threads: [], threadsFor: "", query: "", cal: null, calDay: null, weekStart: null, siteDays: 30, visits: null, loading: {} };

// ---------------------------------------------------------------- helpers
const dayKey = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const todayKey = () => dayKey(new Date());
const addDays = (key, n) => { const d = new Date(`${key}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dow = (key) => new Date(`${key}T12:00:00Z`).getUTCDay();
const fmtDay = (key, o = { weekday: "long", month: "short", day: "numeric" }) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", { ...o, timeZone: "UTC" });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const fmtWhen = (iso) => {
  if (!iso) return "";
  const d = new Date(iso), k = dayKey(d), t = todayKey();
  if (k === t) return fmtTime(iso);
  if (k === addDays(t, -1)) return "Yesterday";
  if (Date.now() - d < 6 * 864e5) return d.toLocaleDateString("en-US", { weekday: "short", timeZone: TZ });
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: TZ });
};
const parseAddr = (a) => { const s = String(Array.isArray(a) ? a[0] ?? "" : a ?? ""); const m = s.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/); return m ? { name: m[1].trim() || m[2], email: m[2] } : { name: s.split("@")[0] || s, email: s }; };
const compact = (n) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n)));
const greet = () => { const h = Number(new Date().toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: TZ })); return h < 5 ? "Up late" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };
const haptic = () => { try { navigator.vibrate?.(8); } catch { /* not supported */ } };
const ICON = {
  refresh: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  archive: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="4.5" rx="1.5"/><path d="M5.5 9v9a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5V9M10 13h4"/></svg>',
  unread: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/></svg>',
  pen: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>',
  out: '<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  clip: '<svg viewBox="0 0 24 24"><path d="m21 11-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7"/></svg>',
};

let toastT;
function toast(msg, bad = false) {
  const t = $("#toast"); t.textContent = msg; t.classList.toggle("bad", bad); t.classList.add("on");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 2600);
}

// ---------------------------------------------------------------- server
async function hub(area, body = {}) {
  if (DEMO) return demoHub(area, body);
  const { data } = await db.auth.getSession();
  const token = data.session?.access_token;
  if (!token) { showLogin(); throw new Error("Sign in first."); }
  const r = await fetch(HUB, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: cfg.supabaseAnonKey }, body: JSON.stringify({ area, ...body }) });
  const d = await r.json().catch(() => ({}));
  if (r.status === 403) { showLogin("Sign in again to continue."); throw new Error(d.error || "Sign in first."); }
  if (!r.ok) throw new Error(d.error || `Something went wrong (${r.status}).`);
  return d;
}

// ---------------------------------------------------------------- shell
const VIEWS = ["today", "mail", "cal", "sites"];
function setView(v, { push = true } = {}) {
  if (!VIEWS.includes(v)) v = "today";
  const from = VIEWS.indexOf(st.v), to = VIEWS.indexOf(v);
  st.v = v; $("#app").dataset.v = v;
  VIEWS.forEach((k, i) => {
    const el = $(`#v-${k}`);
    el.classList.toggle("on", k === v);
    el.classList.toggle("left", i < to);
  });
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
  $("#tab-pill").style.transform = `translateX(${to * 100}%)`;
  if (push && from !== to) history.replaceState(null, "", `#${v}`);
  render(v);
}
function render(v = st.v) {
  if (v === "today") renderToday();
  if (v === "mail") renderMail();
  if (v === "cal") renderCal();
  if (v === "sites") renderSites();
}
function head(title, sub = "", right = "") {
  return `<div class="head"><div><h1>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ""}</div>${right}</div><div class="ptr" aria-hidden="true">${ICON.refresh}</div>`;
}

// ---------------------------------------------------------------- data
async function loadHome(force = false) {
  if (st.home && !force) return st.home;
  st.home = await hub("home");
  st.cal = st.home.calendar; st.visits = st.home.visits;
  updateBadge();
  return st.home;
}
const inboxes = () => st.home?.inboxes || [];
const unread = (acct) => inboxes().filter((i) => !acct || i.account === acct).reduce((n, i) => n + (Number(i.unread) || 0), 0);
function updateBadge() {
  const n = unread(), b = $("#mail-badge");
  b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n);
  try { navigator.setAppBadge?.(n || undefined); if (!n) navigator.clearAppBadge?.(); } catch { /* not supported */ }
}

// ---------------------------------------------------------------- charts
function linePath(vals, w, h, pad = 3) {
  const max = Math.max(1, ...vals), n = vals.length;
  const pts = vals.map((v, i) => [pad + (i * (w - pad * 2)) / Math.max(1, n - 1), h - pad - (v / max) * (h - pad * 2)]);
  // smooth with a simple cardinal curve
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) {
    const p0 = pts[i - 2] || pts[i - 1], p1 = pts[i - 1], p2 = pts[i], p3 = pts[i + 1] || p2, t = 0.18;
    d += ` C${(p1[0] + (p2[0] - p0[0]) * t).toFixed(1)},${(p1[1] + (p2[1] - p0[1]) * t).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) * t).toFixed(1)},${(p2[1] - (p3[1] - p1[1]) * t).toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return { d, area: `${d} L${pts.at(-1)[0].toFixed(1)},${h} L${pts[0][0].toFixed(1)},${h} Z`, pts, max };
}
function spark(vals, cls) {
  const { d, area } = linePath(vals, 300, 46);
  return `<svg class="spark ${cls}" viewBox="0 0 300 46" preserveAspectRatio="none" aria-hidden="true"><path class="a" d="${area}"/><path class="l" d="${d}" pathLength="1" style="--len:1"/></svg>`;
}
function bigChart(series, cls) {
  const W = 340, H = 120, vals = series.map((s) => s.visits);
  const { d, area, pts, max } = linePath(vals, W, H - 16, 2);
  const lbl = [0, Math.floor(series.length / 2), series.length - 1].map((i) => `<text x="${pts[i][0]}" y="${H}" text-anchor="${i === 0 ? "start" : i === series.length - 1 ? "end" : "middle"}">${esc(fmtDay(series[i].day, { month: "short", day: "numeric" }))}</text>`).join("");
  return `<svg class="chart ${cls}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Visits per day, highest ${max}">
    <line class="g" x1="0" x2="${W}" y1="${H - 16}" y2="${H - 16}"/>
    <path class="a" d="${area.replace(`L${pts.at(-1)[0].toFixed(1)},${H - 16}`, `L${pts.at(-1)[0].toFixed(1)},${H - 16}`)}" style="fill:var(--c)"/>
    <path class="l" d="${d}" pathLength="1" style="--len:1"/>${lbl}
    <g class="tip"><line x1="0" x2="0" y1="0" y2="${H - 16}" stroke="var(--line2)"/><circle r="4" fill="var(--c)" cx="0" cy="0"/><text y="-6" text-anchor="middle" style="fill:var(--hi);font-size:11px;font-weight:800"></text></g>
  </svg>`;
}
function wireChart(svg, series) {
  if (!svg) return;
  const W = 340, H = 104, vals = series.map((s) => s.visits);
  const { pts } = linePath(vals, W, H, 2);
  const tip = svg.querySelector(".tip"), line = tip.querySelector("line"), dot = tip.querySelector("circle"), tx = tip.querySelector("text");
  const at = (e) => {
    const r = svg.getBoundingClientRect(), x = ((e.touches?.[0] || e).clientX - r.left) / r.width * W;
    let i = Math.round((x / W) * (pts.length - 1)); i = Math.max(0, Math.min(pts.length - 1, i));
    const [px, py] = pts[i];
    line.setAttribute("x1", px); line.setAttribute("x2", px); dot.setAttribute("cx", px); dot.setAttribute("cy", py);
    tx.setAttribute("x", Math.max(30, Math.min(W - 30, px))); tx.setAttribute("y", Math.max(12, py - 10));
    tx.textContent = `${series[i].visits} · ${fmtDay(series[i].day, { month: "short", day: "numeric" })}`;
    svg.classList.add("hover");
  };
  svg.addEventListener("pointermove", at); svg.addEventListener("pointerdown", at);
  svg.addEventListener("touchmove", at, { passive: true });
  const off = () => svg.classList.remove("hover");
  svg.addEventListener("pointerleave", off); svg.addEventListener("touchend", () => setTimeout(off, 1200));
}
function countUp(root) {
  root.querySelectorAll("[data-count]").forEach((el) => {
    const end = Number(el.dataset.count) || 0;
    if (reduce || end < 2) { el.textContent = compact(end); return; }
    const t0 = performance.now(), dur = 900;
    const step = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = compact(end * e); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}
function sumRange(series, days, offset = 0) {
  const s = series.slice(series.length - days - offset, series.length - offset);
  return { visits: s.reduce((n, x) => n + x.visits, 0), views: s.reduce((n, x) => n + x.views, 0) };
}
function delta(cur, prev) {
  if (!prev) return cur ? '<span class="delta up">New</span>' : "";
  if (prev < 10) return cur === prev ? "" : `<span class="delta ${cur > prev ? "up" : "down"}">${cur > prev ? "Up" : "Down"} from ${prev}</span>`;
  const p = Math.round(((cur - prev) / prev) * 100);
  if (p > 999) return '<span class="delta up">10x+</span>';
  return `<span class="delta ${p >= 0 ? "up" : "down"}">${p >= 0 ? "+" : ""}${p}%</span>`;
}

// ---------------------------------------------------------------- today
function evRow(e, i = 0) {
  const p = e.platforms || [], story = p.some((x) => x.story);
  const where = e.kind === "idea" ? "Idea" : [...new Set(p.map((x) => (x.story ? "Story" : x.platform === "instagram" ? "Instagram" : x.platform === "linkedin" ? "LinkedIn" : x.platform === "twitter" ? "X" : x.platform)))].join(" + ");
  const thumb = e.video ? `<span class="thumb"><video src="${esc(e.video)}#t=1" muted playsinline preload="metadata"></video></span>`
    : e.thumb ? `<span class="thumb" style="background-image:url('${esc(e.thumb)}')"></span>` : `<span class="thumb">${e.kind === "idea" ? "Idea" : story ? "Story" : "Post"}</span>`;
  const status = e.status === "published" ? "Posted" : e.status === "failed" ? "Failed" : "";
  return `<button class="ev rise press" style="--i:${i}" data-ev="${esc(e.id)}">${thumb}<span class="t"><b>${esc(cleanTitle(e.title))}</b><span class="brand ${e.brand}"><i></i>${BRAND[e.brand]} · ${esc(where)}${status ? ` · ${status}` : ""}</span></span><span class="time">${e.kind === "idea" ? "" : esc(fmtTime(e.at))}</span></button>`;
}
const cleanTitle = (t) => String(t || "").replace(/^Story \d+ \(Brass Awning IG story\):\s*/, "").replace(/^Story \d+:\s*/, "") || "Untitled";

async function renderToday() {
  const v = $("#v-today");
  if (!st.home) { v.innerHTML = head(greet(), "Loading your day…") + '<div class="skel"></div><div class="skel"></div><div class="skel"></div>'; try { await loadHome(); } catch (e) { v.innerHTML = head(greet()) + `<div class="note">${esc(e.message)}</div>`; return; } if (st.v !== "today") return; }
  const h = st.home, t = todayKey();
  const evs = (h.calendar?.events || []).filter((e) => e.day >= t).slice(0, 6);
  const vis = h.visits;
  const site = (k) => {
    const s = vis?.[k]?.series || []; if (!s.length) return "";
    const cur = sumRange(s, 7), prev = sumRange(s, 7, 7);
    return `<button class="card press rise ${k}" style="--i:${k === "tbd" ? 2 : 3}" data-go="sites"><span class="brand ${k}"><i></i>${k === "tbd" ? "techbydave.com" : "brassawning.com"}</span>
      <div style="display:flex;align-items:baseline;gap:8px;margin-top:10px"><span class="big num" data-count="${cur.visits}">0</span>${delta(cur.visits, prev.visits)}</div>
      <div class="label" style="margin-top:4px">visits this week</div>${spark(s.slice(-14).map((x) => x.visits), k)}</button>`;
  };
  const errs = Object.entries(h.mailErrors || {});
  v.innerHTML = head(greet(), fmtDay(t), `<button class="iconbtn" id="today-refresh" aria-label="Refresh">${ICON.refresh}</button>`) + `
    <button class="card press rise" style="--i:0;width:100%;text-align:left" data-go="mail">
      <div class="label">Unread mail</div>
      <div class="inboxsum" style="margin-top:10px">
        <div><span class="big num" data-count="${unread()}">0</span></div>
        <div style="display:grid;gap:6px;justify-items:end"><span class="brand tbd"><i></i>TechByDave <b class="num">${unread("tbd")}</b></span><span class="brand ba"><i></i>Brass Awning <b class="num">${unread("ba")}</b></span></div>
      </div>
      ${errs.length ? `<div class="note" style="margin-top:12px">${errs.map(([k, m]) => `${BRAND[k] || "Mail"}: ${esc(m)}`).join("<br>")}</div>` : ""}
    </button>
    <div class="grid2" style="margin-top:12px">${site("tbd")}${site("ba")}</div>
    <div class="sec"><h2>Coming up</h2><button data-go="cal">Calendar</button></div>
    <div class="card" style="padding:6px">${evs.length ? evs.map((e, i) => `${i === 0 || evs[i - 1].day !== e.day ? `<div class="dayhead" style="margin:10px 10px 2px">${e.day === t ? "Today" : e.day === addDays(t, 1) ? "Tomorrow" : esc(fmtDay(e.day))}</div>` : ""}${evRow(e, i + 4)}`).join("") : '<div class="empty"><b>Nothing planned</b>Scheduled posts and ideas show up here.</div>'}</div>`;
  countUp(v);
  $("#today-refresh").onclick = (e) => refresh(e.currentTarget);
}

async function refresh(btn) {
  btn?.classList.add("spin"); haptic();
  try { await loadHome(true); st.threadsFor = ""; render(); toast("Up to date"); }
  catch (e) { toast(e.message, true); }
  finally { btn?.classList.remove("spin"); }
}

// ---------------------------------------------------------------- mail
function seg(id, opts, on) {
  return `<div class="seg" id="${id}" role="tablist">${opts.map(([k, l]) => `<button role="tab" data-k="${k}" class="${k === on ? "on" : ""}" aria-selected="${k === on}">${l}</button>`).join("")}<span class="knob"></span></div>`;
}
function placeKnob(el) {
  const bs = [...el.querySelectorAll("button")], i = bs.findIndex((b) => b.classList.contains("on")), knob = el.querySelector(".knob"); if (i < 0) return;
  knob.style.width = `calc((100% - 8px) / ${bs.length})`; knob.style.transform = `translateX(${i * 100}%)`;
}
function bindSeg(el, fn) {
  requestAnimationFrame(() => placeKnob(el));
  el.onclick = (e) => {
    const b = e.target.closest("button"); if (!b || b.classList.contains("on")) return;
    el.querySelectorAll("button").forEach((x) => { x.classList.toggle("on", x === b); x.setAttribute("aria-selected", String(x === b)); });
    placeKnob(el); haptic(); fn(b.dataset.k);
  };
}
async function loadThreads(force = false) {
  const key = `${st.mailFilter}|${st.query}`;
  if (!force && st.threadsFor === key) return st.threads;
  const list = inboxes().filter((i) => st.mailFilter === "all" || i.account === st.mailFilter);
  const out = [];
  for (const ib of list) {
    try {
      const r = await hub("mail", { op: "threads", account: ib.account, inbox: ib.id, folder: "inbox", query: st.query || undefined, limit: 30 });
      out.push(...(r.threads || []).map((t) => ({ ...t, _inbox: ib.id, _acct: ib.account, _to: ib.email_address })));
    } catch (e) { toast(`${BRAND[ib.account]}: ${e.message}`, true); }
  }
  out.sort((a, b) => String(b.received_at || b.updated_at || "").localeCompare(String(a.received_at || a.updated_at || "")));
  st.threads = out; st.threadsFor = key;
  return out;
}
function threadRow(t, i) {
  const f = parseAddr(t.from), init = (f.name || "?").trim()[0]?.toUpperCase() || "?";
  return `<button class="row ${t.read ? "" : "unread"} rise" style="--i:${Math.min(i, 12)}" data-t="${esc(t.id)}" data-ib="${esc(t._inbox)}">
    ${t.read ? "" : '<i class="dot"></i>'}<span class="av ${t._acct}">${esc(init)}</span>
    <span class="m"><span class="top"><span class="who">${esc(f.name)}${t.email_count > 1 ? ` <span class="chip">${t.email_count}</span>` : ""}</span><span class="when">${esc(fmtWhen(t.received_at || t.updated_at))}</span></span>
    <span class="subj">${t.has_attachment ? `<span class="ic" style="display:inline-block;width:14px;height:14px;vertical-align:-2px">${ICON.clip}</span> ` : ""}${esc(t.subject || "(No subject)")}</span>
    <span class="brand ${t._acct}" style="font-size:11px;margin-top:4px"><i></i>${esc(t._to || BRAND[t._acct])}</span></span></button>`;
}
let searchT;
async function renderMail(force = false) {
  const v = $("#v-mail");
  if (!$("#mail-list", v)) {
    v.innerHTML = head("Mail", "", `<button class="iconbtn" id="mail-refresh" aria-label="Refresh">${ICON.refresh}</button>`) +
      seg("mail-seg", [["all", "All"], ["tbd", "TechByDave"], ["ba", "Brass Awning"]], st.mailFilter) +
      `<label class="search">${ICON.search}<input id="mail-q" type="search" placeholder="Search mail" enterkeyhint="search" value="${esc(st.query)}"></label><div id="mail-list"></div>`;
    if (!$("#fab")) document.body.querySelector("#app").insertAdjacentHTML("beforeend", `<button class="fab" id="fab" aria-label="New email">${ICON.pen}</button>`);
    $("#fab").onclick = () => compose();
    bindSeg($("#mail-seg"), (k) => { st.mailFilter = k; renderMail(); });
    $("#mail-refresh").onclick = async (e) => { e.currentTarget.classList.add("spin"); try { await loadHome(true); await renderMail(true); } finally { $("#mail-refresh")?.classList.remove("spin"); } };
    $("#mail-q").oninput = (e) => { clearTimeout(searchT); searchT = setTimeout(() => { st.query = e.target.value.trim(); renderMail(); }, 400); };
    $("#mail-list").onclick = (e) => { const b = e.target.closest("[data-t]"); if (b) openThread(b.dataset.ib, b.dataset.t); };
  } else placeKnob($("#mail-seg"));
  const list = $("#mail-list");
  if (!st.home) { list.innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel"></div>'; try { await loadHome(); } catch (e) { list.innerHTML = `<div class="note">${esc(e.message)}</div>`; return; } }
  const key = `${st.mailFilter}|${st.query}`;
  if (force || st.threadsFor !== key) list.innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel"></div><div class="skel"></div>';
  const threads = await loadThreads(force);
  if (`${st.mailFilter}|${st.query}` !== key) return;
  $("#v-mail .sub")?.remove();
  const n = unread(st.mailFilter === "all" ? null : st.mailFilter);
  $("#v-mail .head div").insertAdjacentHTML("beforeend", `<div class="sub">${n ? `${n} unread` : "All caught up"}</div>`);
  list.innerHTML = threads.length ? threads.map(threadRow).join("") : `<div class="empty"><b>${st.query ? "Nothing matches" : "Inbox zero"}</b>${st.query ? "Try different words." : "New mail shows up here."}</div>`;
}

// sandboxed frame: no scripts from emails can run in the app
function emailDoc(e) {
  const csp = "default-src 'none'; img-src https: http: data: cid:; style-src 'unsafe-inline'; font-src https: data:";
  const body = e?.html ? String(e.html) : `<pre style="white-space:pre-wrap;word-break:break-word;font:15px/1.55 -apple-system,Arial,sans-serif;margin:0">${esc(e?.text || "(No message)")}</pre>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>html,body{margin:0;background:#fff;color:#1a1a1a;font:15px/1.55 -apple-system,Arial,sans-serif;overflow-wrap:anywhere}body{padding:14px 16px}img{max-width:100%;height:auto}table{max-width:100%!important}</style></head><body>${body}</body></html>`;
}
async function openThread(ibId, tid) {
  const t = st.threads.find((x) => x.id === tid && x._inbox === ibId); if (!t) return;
  haptic();
  openSheet(`<div class="sh-top"><button class="iconbtn" data-close aria-label="Close">${ICON.back}</button><h2 id="sheet-title">${esc(t.subject || "(No subject)")}</h2></div>
    <div class="row" style="padding:0 0 12px;gap:8px"><span class="brand ${t._acct}"><i></i>${esc(t._to || BRAND[t._acct])}</span></div>
    <div id="th-msgs"><div class="skel" style="height:220px"></div></div>
    <div class="reply"><textarea id="rp-text" placeholder="Reply…" rows="3"></textarea>
      <div class="acts"><button class="btn ghost sm" id="th-unread">${"Mark unread"}</button><button class="btn ghost sm" id="th-archive">Archive</button><button class="btn primary sm" id="rp-send">Send</button></div></div>`);
  let emails = [];
  try {
    emails = (await hub("mail", { op: "thread", account: t._acct, inbox: ibId, thread: tid })).emails || [];
  } catch (e) { $("#th-msgs").innerHTML = `<div class="note">${esc(e.message)}</div>`; return; }
  const box = $("#th-msgs"); if (!box) return;
  box.innerHTML = emails.map((e, i) => {
    const f = parseAddr(e.from);
    return `<div class="msg" style="--i:${i}"><div class="msg-h"><span class="av ${t._acct}" style="width:34px;height:34px;font-size:13px">${esc((f.name || "?")[0].toUpperCase())}</span>
      <div style="min-width:0;flex:1"><div class="who">${esc(f.name)}</div><div class="meta">${esc(f.email)} · ${esc(fmtWhen(e.received_at || e.created_at))}</div></div></div>
      <iframe sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" title="Email from ${esc(f.name)}" data-i="${i}"></iframe>
      ${e.attachments?.length ? `<div class="atts">${e.attachments.map((a) => `<span class="chip">${ICON.clip.replace("<svg", '<svg class="ic" style="width:12px;height:12px"')}${esc(a.filename || "attachment")}</span>`).join("")}</div>` : ""}</div>`;
  }).join("") || '<div class="empty">This conversation is empty.</div>';
  box.querySelectorAll("iframe").forEach((fr) => {
    fr.srcdoc = emailDoc(emails[Number(fr.dataset.i)]);
    fr.onload = () => { try { const d = fr.contentDocument; const fit = () => { fr.style.height = `${Math.min(Math.max(d.documentElement.scrollHeight, 80), 6000)}px`; }; fit(); d.querySelectorAll("img").forEach((im) => im.addEventListener("load", fit)); } catch { fr.style.height = "420px"; } };
  });
  if (!t.read) { t.read = true; hub("mail", { op: "update", account: t._acct, inbox: ibId, thread: tid, read: true }).then(() => { const ib = inboxes().find((i) => i.id === ibId); if (ib && ib.unread) ib.unread--; updateBadge(); }).catch(() => {}); }
  const last = [...emails].reverse().find((e) => e.direction !== "outbound") || emails.at(-1);
  $("#rp-send").onclick = async (ev) => {
    const text = $("#rp-text").value; if (!text.trim()) return toast("Write a reply first.", true);
    if (!last) return;
    const b = ev.currentTarget; b.disabled = true; b.textContent = "Sending…";
    try { await hub("mail", { op: "reply", account: t._acct, inbox: ibId, thread: tid, email: last.id, text, idem: `app-reply-${tid}-${Date.now()}` }); haptic(); toast("Reply sent"); closeSheet(); }
    catch (e) { toast(e.message, true); b.disabled = false; b.textContent = "Send"; }
  };
  $("#th-archive").onclick = async () => {
    try { await hub("mail", { op: "update", account: t._acct, inbox: ibId, thread: tid, folder: "archive" }); st.threads = st.threads.filter((x) => x !== t); toast("Archived"); closeSheet(); renderMail(); }
    catch (e) { toast(e.message, true); }
  };
  $("#th-unread").onclick = async () => {
    try { await hub("mail", { op: "update", account: t._acct, inbox: ibId, thread: tid, read: false }); t.read = false; const ib = inboxes().find((i) => i.id === ibId); if (ib) ib.unread = (Number(ib.unread) || 0) + 1; updateBadge(); toast("Marked unread"); closeSheet(); renderMail(); }
    catch (e) { toast(e.message, true); }
  };
}
function compose() {
  const ibs = inboxes(); if (!ibs.length) return toast("No inboxes yet.", true);
  const pick = st.mailFilter === "all" ? ibs[0] : ibs.find((i) => i.account === st.mailFilter) || ibs[0];
  openSheet(`<div class="sh-top"><button class="iconbtn" data-close aria-label="Close">${ICON.close}</button><h2 id="sheet-title">New email</h2><button class="btn primary sm" id="cp-send">Send</button></div>
    <form class="form" id="cp" onsubmit="return false">
      <label>From<select id="cp-from">${ibs.map((i) => `<option value="${esc(i.id)}" ${i.id === pick.id ? "selected" : ""}>${esc(i.name ? `${i.name} <${i.email_address}>` : i.email_address)} · ${BRAND[i.account]}</option>`).join("")}</select></label>
      <label>To<input id="cp-to" type="email" multiple inputmode="email" autocomplete="email" placeholder="name@example.com"></label>
      <label>Subject<input id="cp-subj"></label>
      <label>Message<textarea id="cp-text"></textarea></label>
    </form>`);
  $("#cp-send").onclick = async (ev) => {
    const ib = ibs.find((i) => i.id === $("#cp-from").value);
    const b = ev.currentTarget; b.disabled = true; b.textContent = "Sending…";
    try { await hub("mail", { op: "send", account: ib.account, inbox: ib.id, to: $("#cp-to").value, subject: $("#cp-subj").value, text: $("#cp-text").value, idem: `app-send-${Date.now()}` }); haptic(); toast("Email sent"); closeSheet(); }
    catch (e) { toast(e.message, true); b.disabled = false; b.textContent = "Send"; }
  };
}

// ---------------------------------------------------------------- calendar
const weekOf = (key) => addDays(key, -dow(key));
async function ensureCal(from, to) {
  const c = st.cal;
  if (c && c.from <= from && c.to >= to) return c;
  const nf = c ? (from < c.from ? from : c.from) : from, nt = c ? (to > c.to ? to : c.to) : to;
  st.cal = await hub("calendar", { from: nf, to: nt });
  return st.cal;
}
async function renderCal() {
  const v = $("#v-cal"), t = todayKey();
  st.calDay ||= t; st.weekStart ||= weekOf(t);
  const ws = st.weekStart, we = addDays(ws, 6);
  if (!$("#cal-week", v)) {
    v.innerHTML = head("Calendar", "", `<button class="iconbtn" id="cal-today" aria-label="Go to today">${ICON.refresh}</button>`) +
      `<div class="weeknav"><button class="iconbtn" id="cal-prev" aria-label="Previous week">${ICON.left}</button><b id="cal-range"></b><button class="iconbtn" id="cal-next" aria-label="Next week">${ICON.right}</button></div>
       <div class="week" id="cal-week"></div><div class="legend"><span class="brand tbd"><i></i>TechByDave</span><span class="brand ba"><i></i>Brass Awning</span></div><div class="daylist" id="cal-list"></div>`;
    const go = (n) => { st.weekStart = addDays(st.weekStart, n * 7); st.calDay = addDays(st.calDay, n * 7); haptic(); slide($("#cal-week"), n); renderCal(); };
    $("#cal-prev").onclick = () => go(-1); $("#cal-next").onclick = () => go(1);
    $("#cal-today").onclick = () => { st.weekStart = weekOf(t); st.calDay = t; renderCal(); };
    $("#cal-week").onclick = (e) => { const b = e.target.closest("[data-day]"); if (!b) return; st.calDay = b.dataset.day; haptic(); renderCal(); };
    swipe($("#cal-week"), (dir) => go(dir));
    $("#cal-list").onclick = (e) => { const b = e.target.closest("[data-ev]"); if (b) openEvent(b.dataset.ev); };
  }
  $("#cal-range").textContent = `${fmtDay(ws, { month: "short", day: "numeric" })} – ${fmtDay(we, { month: ws.slice(5, 7) === we.slice(5, 7) ? undefined : "short", day: "numeric" })}`;
  let evs = (st.cal?.events || []);
  const paint = () => {
    const byDay = {}; evs.forEach((e) => (byDay[e.day] ||= []).push(e));
    $("#cal-week").innerHTML = [0, 1, 2, 3, 4, 5, 6].map((i) => {
      const k = addDays(ws, i), list = byDay[k] || [], brands = [...new Set(list.map((e) => e.brand))];
      return `<button class="day ${k === t ? "today" : ""} ${k === st.calDay ? "on" : ""}" data-day="${k}" aria-label="${esc(fmtDay(k))}, ${list.length} items"><small>${fmtDay(k, { weekday: "narrow" })}</small><b class="num">${Number(k.slice(8))}</b><span class="dots">${brands.map((b) => `<i class="${b}"></i>`).join("")}</span></button>`;
    }).join("");
    const day = byDay[st.calDay] || [];
    $("#cal-list").innerHTML = `<div class="dayhead">${st.calDay === t ? "Today" : esc(fmtDay(st.calDay))}</div><div class="card" style="padding:6px">${day.length ? day.map((e, i) => evRow(e, i)).join("") : '<div class="empty"><b>Free day</b>Nothing is scheduled.</div>'}</div>`;
  };
  paint();
  if (!st.cal || st.cal.from > ws || st.cal.to < we) {
    if (!st.cal) $("#cal-list").innerHTML = '<div class="skel"></div><div class="skel"></div>';
    try { await ensureCal(addDays(ws, -7), addDays(we, 35)); evs = st.cal.events; if (st.weekStart === ws) paint(); }
    catch (e) { $("#cal-list").innerHTML = `<div class="note">${esc(e.message)}</div>`; }
  }
}
function openEvent(id) {
  const e = (st.cal?.events || []).find((x) => x.id === id) || (st.home?.calendar?.events || []).find((x) => x.id === id); if (!e) return;
  haptic();
  const media = e.video ? `<video src="${esc(e.video)}" controls playsinline muted style="width:100%;border-radius:18px;max-height:62vh;background:#000"></video>`
    : e.thumb ? `<img src="${esc(e.thumb)}" alt="" style="width:100%;border-radius:18px;max-height:62vh;object-fit:contain;background:var(--panel)">` : "";
  const story = (e.platforms || []).some((x) => x.story);
  openSheet(`<div class="sh-top"><button class="iconbtn" data-close aria-label="Close">${ICON.close}</button><h2 id="sheet-title">${esc(cleanTitle(e.title))}</h2></div>
    <div class="stack">
      <div style="display:flex;gap:8px;flex-wrap:wrap"><span class="chip brand ${e.brand}"><i></i>${BRAND[e.brand]}</span>${(e.platforms || []).map((p) => `<span class="chip">${esc(p.story ? "Instagram Story" : p.platform)}${p.user ? ` · @${esc(p.user)}` : ""}</span>`).join("")}<span class="chip">${esc(e.kind === "idea" ? "Idea" : e.status === "published" ? "Posted" : e.status === "failed" ? "Failed" : "Scheduled")}</span></div>
      <div class="label">${esc(fmtDay(e.day))}${e.kind === "idea" ? "" : ` · ${esc(fmtTime(e.at))}`}</div>
      ${media}
      ${e.text ? `<div class="card" style="white-space:pre-wrap;font-size:15px">${esc(e.text)}</div>` : ""}
      ${story ? '<div class="note">Stories post without a link sticker or caption. After it goes live, add it to a highlight from your Story archive in Instagram.</div>' : ""}
      <div class="links">${(e.platforms || []).filter((p) => p.url).map((p) => `<a class="btn ghost sm" href="${esc(p.url)}" target="_blank" rel="noopener">${ICON.out.replace("<svg", '<svg class="ic"')} View on ${esc(p.platform)}</a>`).join("")}
        <a class="btn ghost sm" href="${e.brand === "ba" ? "https://dashboard.brassawning.com/#/schedule" : "https://dashboard.techbydave.com/#calendar"}" target="_blank" rel="noopener">Open dashboard</a></div>
    </div>`);
}

// ---------------------------------------------------------------- sites
async function renderSites() {
  const v = $("#v-sites");
  if (!$("#site-seg", v)) {
    v.innerHTML = head("Sites", "Visits to your two websites", `<button class="iconbtn" id="site-refresh" aria-label="Refresh">${ICON.refresh}</button>`) +
      `<div class="range">${seg("site-seg", [["7", "7 days"], ["30", "30 days"], ["90", "90 days"]], String(st.siteDays))}</div><div id="site-cards" class="stack"></div>`;
    bindSeg($("#site-seg"), async (k) => { st.siteDays = Number(k); await loadVisits(); paintSites(); });
    $("#site-refresh").onclick = async (e) => { e.currentTarget.classList.add("spin"); try { await loadVisits(true); paintSites(); toast("Up to date"); } catch (er) { toast(er.message, true); } finally { $("#site-refresh")?.classList.remove("spin"); } };
  } else placeKnob($("#site-seg"));
  if (!st.visits) { $("#site-cards").innerHTML = '<div class="skel" style="height:260px"></div><div class="skel" style="height:260px"></div>'; }
  try { await loadVisits(); } catch (e) { $("#site-cards").innerHTML = `<div class="note">${esc(e.message)}</div>`; return; }
  paintSites();
}
async function loadVisits(force = false) {
  if (!force && st.visits && st.visits.days >= st.siteDays) return st.visits;
  st.visits = await hub("visits", { days: Math.max(st.siteDays, 30) });
  return st.visits;
}
function paintSites() {
  const V = st.visits, D = st.siteDays; if (!V) return;
  const card = (k, i) => {
    const s = V[k].series, cur = sumRange(s, D), prev = sumRange(s, D, D), shown = s.slice(-D);
    const bars = (title, list) => {
      if (!list?.length) return "";
      const max = Math.max(...list.map((x) => x.n));
      return `<div class="label" style="margin-top:18px">${title}</div><div class="bars">${list.map((x) => `<div class="bar ${k}" style="--w:${Math.max(6, (x.n / max) * 100)}%"><span>${esc(x.k)}</span><b class="num">${x.n}</b></div>`).join("")}</div>`;
    };
    return `<article class="card site ${k} rise" style="--i:${i}">
      <div class="toprow"><div><span class="brand ${k}"><i></i>${BRAND[k]}</span><h3 style="margin-top:6px">${esc(V[k].site)}</h3></div>${delta(cur.visits, prev.visits)}</div>
      <div class="nums"><div><b class="big num" data-count="${cur.visits}">0</b><span>visits</span></div><div><b class="num" style="font-size:22px;color:var(--txt);font-weight:800" data-count="${cur.views}">0</b><span>page views</span></div><div><b class="num" style="font-size:22px;color:var(--txt);font-weight:800" data-count="${Math.round(cur.visits / D)}">0</b><span>a day</span></div></div>
      ${bigChart(shown, k)}
      ${k === "ba" ? bars("Top pages", V.ba.pages) + bars("Where visitors came from", V.ba.referrers) : ""}
      <div class="links"><a class="btn ghost sm" href="https://${V[k].site}" target="_blank" rel="noopener">${ICON.out.replace("<svg", '<svg class="ic"')} Open site</a><a class="btn ghost sm" href="${k === "ba" ? "https://dashboard.brassawning.com/#/visits" : "https://dashboard.techbydave.com/"}" target="_blank" rel="noopener">Dashboard</a></div>
    </article>`;
  };
  const box = $("#site-cards");
  box.innerHTML = card("tbd", 0) + card("ba", 1) + (V.ba.pages?.length ? "" : '<p class="fine" style="text-align:center">Top pages appear once brassawning.com gets visits.</p>');
  countUp(box);
  box.querySelectorAll(".chart").forEach((svg, i) => wireChart(svg, V[i === 0 ? "tbd" : "ba"].series.slice(-D)));
}

// ---------------------------------------------------------------- sheet
let sheetY0 = null;
function openSheet(html) {
  const w = $("#sheet"); $("#sheet-body").innerHTML = html; $("#sheet-body").scrollTop = 0;
  w.hidden = false; w.querySelector(".sheet").style.setProperty("--drag", "0px");
  requestAnimationFrame(() => requestAnimationFrame(() => w.classList.add("on")));
  document.body.style.overflow = "hidden";
}
function closeSheet() {
  const w = $("#sheet"); w.classList.remove("on");
  setTimeout(() => { if (!w.classList.contains("on")) { w.hidden = true; $("#sheet-body").innerHTML = ""; } }, 480);
}
function wireSheet() {
  const w = $("#sheet"), sh = w.querySelector(".sheet"), body = $("#sheet-body");
  w.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) closeSheet(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && !w.hidden) closeSheet(); });
  sh.addEventListener("touchstart", (e) => { if (body.scrollTop > 0 && !e.target.closest(".grab,.sh-top")) return; sheetY0 = e.touches[0].clientY; }, { passive: true });
  sh.addEventListener("touchmove", (e) => {
    if (sheetY0 == null) return;
    const dy = e.touches[0].clientY - sheetY0;
    if (dy <= 0) { sh.style.setProperty("--drag", "0px"); return; }
    sh.classList.add("dragging"); sh.style.setProperty("--drag", `${dy * 0.9}px`);
  }, { passive: true });
  sh.addEventListener("touchend", (e) => {
    if (sheetY0 == null) return;
    const dy = e.changedTouches[0].clientY - sheetY0; sheetY0 = null;
    sh.classList.remove("dragging");
    if (dy > 120) closeSheet(); else sh.style.setProperty("--drag", "0px");
  });
}

// ---------------------------------------------------------------- gestures
function swipe(el, fn) {
  let x0 = null, y0 = 0;
  el.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  el.addEventListener("touchend", (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) fn(dx < 0 ? 1 : -1);
  });
}
function slide(el, dir) {
  if (reduce || !el.animate) return;
  el.animate([{ transform: `translateX(${dir * 40}px)`, opacity: 0.2 }, { transform: "none", opacity: 1 }], { duration: 380, easing: "cubic-bezier(.2,.8,.2,1)" });
}
function pullToRefresh(view) {
  let y0 = null, pulled = 0;
  view.addEventListener("touchstart", (e) => { y0 = view.scrollTop <= 0 ? e.touches[0].clientY : null; pulled = 0; }, { passive: true });
  view.addEventListener("touchmove", (e) => {
    if (y0 == null) return;
    pulled = Math.max(0, e.touches[0].clientY - y0);
    const p = view.querySelector(".ptr"); if (!p) return;
    p.style.transition = "none"; p.style.height = `${Math.min(64, pulled * 0.45)}px`;
    p.querySelector("svg").style.transform = `rotate(${pulled * 2}deg)`;
  }, { passive: true });
  view.addEventListener("touchend", async () => {
    const p = view.querySelector(".ptr"); if (y0 == null || !p) return; y0 = null;
    p.style.transition = "";
    if (pulled > 110) {
      p.style.height = "44px"; p.querySelector("svg").style.animation = "spin .8s linear infinite"; haptic();
      try { await loadHome(true); st.threadsFor = ""; if (st.v === "sites") await loadVisits(true); if (st.v === "cal") st.cal = st.home.calendar; render(); toast("Up to date"); }
      catch (e) { toast(e.message, true); }
    }
    const np = view.querySelector(".ptr"); if (np) { np.style.height = "0px"; np.querySelector("svg").style.animation = ""; }
  });
}

// ---------------------------------------------------------------- sign in
function showLogin(msg = "") {
  $("#boot").classList.add("out"); $("#app").hidden = true; $("#login").hidden = false;
  $("#login-err").textContent = msg;
}
async function enter() {
  $("#login").hidden = true; $("#app").hidden = false;
  $("#boot").classList.add("out");
  setView((location.hash || "#today").slice(1), { push: false });
}
async function boot() {
  wireSheet();
  document.querySelectorAll(".view").forEach(pullToRefresh);
  $("#tabs").onclick = (e) => { const b = e.target.closest("button"); if (b) { haptic(); setView(b.dataset.v); } };
  document.addEventListener("click", (e) => { const g = e.target.closest("[data-go]"); if (g) { haptic(); setView(g.dataset.go); } });
  $("#v-today").addEventListener("click", (e) => { const b = e.target.closest("[data-ev]"); if (b) { e.stopPropagation(); openEvent(b.dataset.ev); } }, true);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && st.home && Date.now() - (st.loadedAt || 0) > 120000) { st.loadedAt = Date.now(); loadHome(true).then(() => { st.threadsFor = ""; render(); }).catch(() => {}); } });
  if ("serviceWorker" in navigator && !DEMO) navigator.serviceWorker.register("sw.js").catch(() => {});

  if (DEMO) return enter();
  try {
    const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm");
    db = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
  } catch { return showLogin("Couldn't load. Check your connection and reopen the app."); }
  $("#login-form").onsubmit = async (e) => {
    e.preventDefault();
    const b = e.target.querySelector("button"); b.disabled = true; b.textContent = "Signing in…"; $("#login-err").textContent = "";
    try {
      const { error } = await db.auth.signInWithPassword({ email: $("#login-email").value.trim(), password: $("#login-pw").value });
      if (error) throw error;
      const { data: ok } = await db.rpc("is_admin");
      if (ok !== true) { await db.auth.signOut(); throw new Error("This account doesn't have access."); }
      $("#login-pw").value = ""; await enter();
    } catch (er) { $("#login-err").textContent = er.message || "Couldn't sign in."; }
    finally { b.disabled = false; b.textContent = "Sign in"; }
  };
  const { data } = await db.auth.getSession();
  if (!data.session) return showLogin();
  st.loadedAt = Date.now();
  enter();
}

// ---------------------------------------------------------------- demo data (?demo)
function demoHub(area, p) {
  const t = todayKey(), rnd = (s) => { let x = Math.sin(s) * 10000; return x - Math.floor(x); };
  const series = (seed, base) => Array.from({ length: 180 }, (_, i) => { const day = addDays(t, i - 179); const v = Math.round(base * (0.6 + rnd(seed + i) * 0.8) * (1 + i / 300)); return { day, visits: v, views: Math.round(v * 1.7) }; });
  const vis = { days: 90, tbd: { site: "techbydave.com", series: series(3, 40) }, ba: { site: "brassawning.com", series: series(9, 9), pages: [{ k: "/", n: 214 }, { k: "/plans/", n: 88 }, { k: "/process/", n: 51 }, { k: "/websites-for-restaurants.html", n: 33 }], referrers: [{ k: "instagram.com", n: 64 }, { k: "google.com", n: 41 }, { k: "linkedin.com", n: 12 }] } };
  const ib = [{ id: "ib1", name: "Dave", email_address: "dave@techbydave.com", unread: 2, account: "tbd" }, { id: "ib2", name: "Brass Awning", email_address: "info@brassawning.com", unread: 3, account: "ba" }];
  const ev = [];
  for (let i = 0; i < 30; i++) ev.push({ id: `s${i}`, kind: "post", day: addDays(t, i + 1), at: `${addDays(t, i + 1)}T17:17:00Z`, brand: "ba", status: "scheduled", title: `Story ${i + 1} (Brass Awning IG story): Tip ${i + 1}`, platforms: [{ platform: "instagram", user: "brassawning", story: true }], thumb: `../assets/icon.svg` });
  ev.push({ id: "li1", kind: "post", day: addDays(t, 1), at: `${addDays(t, 1)}T13:10:00Z`, brand: "tbd", status: "scheduled", title: "I built my family's restaurant a spreadsheet…", text: "I built my family's restaurant a spreadsheet to run the menu.\n\nThen I turned it into a website.", platforms: [{ platform: "linkedin", user: "davis-theodore" }] });
  ev.push({ id: "id1", kind: "idea", day: t, at: `${t}T12:00:00`, brand: "tbd", status: "planned", title: "Review: DJI Mic Mini 2", platforms: [{ platform: "youtube" }] });
  ev.sort((a, b) => a.at.localeCompare(b.at));
  const threads = { ib1: [{ id: "th-aaaaaaaa1", from: "SmallRig Partnerships <partners@example.com>", subject: "Review unit: DJI Mic Mini 2", received_at: new Date(Date.now() - 3e6).toISOString(), read: false, email_count: 2 }, { id: "th-aaaaaaaa2", from: "Newsletter <hello@example.com>", subject: "Chief Marketing Officer reacted to this post: We're looking for a digital marketing partner for 2027 📱💻 and more words here", received_at: new Date(Date.now() - 9e7).toISOString(), read: true, email_count: 1 }],
    ib2: [{ id: "th-bbbbbbbb1", from: "Maria Lopez <maria@example.com>", subject: "Website for my salon?", received_at: new Date(Date.now() - 6e5).toISOString(), read: false, email_count: 1, has_attachment: true }, { id: "th-bbbbbbbb2", from: "Kwame <kwame@example.com>", subject: "Re: Menu changes for the weekend", received_at: new Date(Date.now() - 2e8).toISOString(), read: true, email_count: 4 }] };
  const wait = (v) => new Promise((r) => setTimeout(() => r(structuredClone(v)), 350));
  if (area === "home") return wait({ inboxes: ib, mailErrors: {}, visits: vis, calendar: { from: addDays(t, -7), to: addDays(t, 45), events: ev } });
  if (area === "visits") return wait(vis);
  if (area === "calendar") return wait({ from: p.from, to: p.to, events: ev });
  if (area === "mail" && p.op === "threads") return wait({ threads: (threads[p.inbox] || []).filter((x) => !p.query || x.subject.toLowerCase().includes(p.query.toLowerCase())) });
  if (area === "mail" && p.op === "thread") return wait({ emails: [{ id: "e1", from: "Maria Lopez <maria@example.com>", received_at: new Date().toISOString(), html: "<p>Hi Dave,</p><p>I saw your Instagram story. How much would a website with online booking be for my salon?</p><p>Thanks,<br>Maria</p>", attachments: [{ filename: "salon-logo.png" }] }] });
  return wait({ ok: true });
}

boot();
