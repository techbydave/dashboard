// Blog maker: the AI drafts in the blog repo's drafts/ folder, one page each, with a slot for every
// question, a photos section and Save / Publish. Reads drafts straight from GitHub; saves and publishes
// through the blog-drafts Edge Function (the same one "Needs you" uses), which holds the GitHub token.

import { placeholders, fillDraft, b64ToText, photoName } from "./drafts.js";
import { fetchDraft, frontmatter, REPO } from "./content.js";
import { demoDraft } from "./demo.js";
import { localIssues, ltCheck, ltPaused, mergeIssues, keyFor, readability, writingScore, highlightHtml } from "./writecheck.js?v=2";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const RAW = `https://raw.githubusercontent.com/${REPO}/main`;
const MAX_PHOTOS = 4; // per save (the Edge Function's limit)
const VERDICTS = ["BUY", "WAIT", "SKIP"];
const CLOCK = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>`;
const TRASH = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/></svg>`;

// ---- markdown helpers ---------------------------------------------------------------------------
const FM_RE = /^---\s*\n([\s\S]*?)\n---\s*\n/;

// Sets (or adds) one "key: value" line in the draft's top section.
export function setFrontmatter(md, key, value) {
  const m = md.match(FM_RE);
  if (!m) return md;
  const line = `${key}: ${String(value).replace(/\s+/g, " ").trim()}`;
  const re = new RegExp(`^${key}:.*$`, "m");
  const fm = re.test(m[1]) ? m[1].replace(re, line) : `${m[1]}\n${line}`;
  return md.replace(FM_RE, `---\n${fm}\n---\n`);
}

// Removes one "key: value" line from the top section.
export function dropFrontmatter(md, key) {
  const m = md.match(FM_RE);
  if (!m) return md;
  const fm = m[1].split("\n").filter((l) => !new RegExp(`^${key}:`).test(l)).join("\n");
  return md.replace(FM_RE, `---\n${fm}\n---\n`);
}

// The "## Question" heading each placeholder sits under (or null for the intro).
function questionFor(md, pos) {
  const before = md.slice(0, pos);
  const hits = [...before.matchAll(/^##\s+(.+)$/gm)];
  return hits.length ? hits[hits.length - 1][1].trim() : null;
}

export function sections(md) {
  return [...md.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1].trim()).filter((h) => !/^my take$/i.test(h));
}

// Puts a photo under a "## heading" (at the end of that section), or near the top.
export function insertPhoto(md, where, snippet) {
  const fm = md.match(FM_RE);
  const bodyStart = fm ? fm[0].length : 0;
  if (where && where !== "top") {
    const re = new RegExp(`^##\\s+${where.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "m");
    const h = re.exec(md);
    if (h) {
      const after = h.index + h[0].length;
      const next = md.slice(after).search(/^##\s+/m);
      const at = next === -1 ? md.length : after + next;
      return `${md.slice(0, at).replace(/\s*$/, "")}\n\n${snippet}\n\n${md.slice(at)}`;
    }
  }
  // Top: after the first paragraph of the post.
  const rest = md.slice(bodyStart);
  const para = rest.search(/\n\s*\n/);
  const at = para === -1 ? md.length : bodyStart + para;
  return `${md.slice(0, at)}\n\n${snippet}\n\n${md.slice(at).replace(/^\s*/, "")}`;
}

// Splits a writer's note into the instruction and its "Facts you can use" list.
function splitHint(hint) {
  const i = hint.search(/Facts you can use:/i);
  const what = (i === -1 ? hint : hint.slice(0, i)).trim();
  const facts = i === -1 ? [] : hint.slice(i).replace(/^Facts you can use:\s*/i, "").split(/\n\s*-\s+/).map((f) => f.replace(/^-\s+/, "").trim()).filter(Boolean);
  return { what, facts };
}

// A small markdown renderer for the preview.
function mdToHtml(md, photoUrls) {
  const body = md.replace(FM_RE, "");
  const inline = (t) => esc(t)
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, src) => `<img alt="${alt}" src="${esc(photoUrls[src.split("/").pop()] || (src.startsWith("../images/") ? `${RAW}/images/${src.slice(10)}` : src))}">`)
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\*([^*]+)\*/g, "<i>$1</i>")
    .replace(/\[\[ADD YOUR ([A-Z ]+):[\s\S]*?\]\]/g, '<mark class="bm-todo">$1 still to write</mark>');
  const out = [];
  for (const block of body.split(/\n\s*\n/)) {
    const b = block.trim(); if (!b) continue;
    if (/^###\s/.test(b)) out.push(`<h4>${inline(b.slice(4))}</h4>`);
    else if (/^##\s/.test(b)) out.push(`<h3>${inline(b.slice(3))}</h3>`);
    else if (/^[-*]\s/m.test(b) && b.split("\n").every((l) => /^\s*[-*]\s/.test(l))) out.push(`<ul>${b.split("\n").map((l) => `<li>${inline(l.replace(/^\s*[-*]\s+/, ""))}</li>`).join("")}</ul>`);
    else if (/^>\s?/.test(b)) out.push(`<blockquote>${inline(b.replace(/^>\s?/gm, ""))}</blockquote>`);
    else out.push(`<p>${inline(b).replace(/\n/g, "<br>")}</p>`);
  }
  return out.join("");
}

async function jpegBase64(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.86));
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Today in Toronto, as YYYY-MM-DD
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
// Scheduling happens in Toronto time, whatever device is used.
const TZ = "America/Toronto";
function tzOffset(date) { // minutes ahead of UTC in Toronto at that moment (e.g. -300)
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(date).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second) - date.getTime()) / 60000);
}
function torontoIso(d, t) { // "2026-12-30", "09:00" -> "2026-12-30T09:00:00-05:00"
  const guess = new Date(`${d}T${t}:00Z`);
  let off = tzOffset(guess); off = tzOffset(new Date(guess.getTime() - off * 60000));
  const sign = off < 0 ? "-" : "+", a = Math.abs(off);
  return `${d}T${t}:00${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}
const parseWhen = (v) => { const t = v ? new Date(String(v).replace(/^["']|["']$/g, "")) : null; return t && !isNaN(t) ? t : null; };
const fmtWhen = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(t).replace(/\./g, "");
const torontoParts = (t) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(t).map((x) => [x.type, x.value])); return { d: `${p.year}-${p.month}-${p.day}`, t: `${p.hour === "24" ? "00" : p.hour}:${p.minute}` }; };
const addDays = (d, n) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const lsGet = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const lsSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const keyOf = (p) => `${p.name}|${p.hint.slice(0, 80)}`; // stable until that slot is filled
const words = (t) => (String(t).trim().match(/\S+/g) || []).length;

const DEMO_LIST = [
  { file: "2026-12-15-refurbished-ps5-pre-order-499-and-ships-dec-18.md", title: "Refurbished PS5 Pre-Order: $499 and Ships Dec. 18", date: "2026-12-15", type: "news", verdict: "BUY", todo: 9 },
  { file: "2026-12-10-nothing-ear-note-price-and-release-date-worth-199.md", title: "Nothing Ear (note) Price and Release Date: Worth $199?", date: "2026-12-10", type: "news", verdict: "WAIT", todo: 3 },
  { file: "2026-11-14-iphone-15-plus-review-worth-it-in-2026.md", title: "iPhone 15 Plus Review: Worth It in 2026?", date: "2026-11-14", type: "review", verdict: "", todo: 0 },
];

export function createBlogMaker({ root, toast, demo = false, endpoint, getToken }) {
  const S = { list: null, err: "", filter: "todo", cur: null, ready: demo, busy: false };
  const $ = (sel) => root.querySelector(sel);

  async function api(action, body = {}) {
    const res = await fetch(endpoint, { method: "POST", headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json" }, body: JSON.stringify({ action, ...body }) });
    let data = {}; try { data = await res.json(); } catch { /* not JSON */ }
    if (res.status === 404 && !data.error) throw new Error("The blog-drafts function isn't deployed in Supabase yet.");
    if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status}).`);
    return data;
  }

  // ---- the list of drafts -------------------------------------------------------------------------
  async function loadList() {
    S.list = null; S.err = ""; drawList();
    try {
      if (demo) { S.list = DEMO_LIST.map((d) => ({ ...d })); }
      else {
        const res = await fetch(`https://api.github.com/repos/${REPO}/contents/drafts?ref=main`, { headers: { Accept: "application/vnd.github+json" }, cache: "no-store" });
        if (res.status === 404) S.list = [];
        else if (!res.ok) throw new Error(res.status === 403 ? "GitHub is limiting requests for a bit. Try again in a few minutes." : `Couldn't load drafts from GitHub (${res.status}).`);
        else {
          const files = (await res.json()).filter((f) => f.type === "file" && f.name.endsWith(".md"));
          S.list = await Promise.all(files.map(async (f) => {
            const md = await fetch(`${RAW}/drafts/${encodeURIComponent(f.name)}?t=${Date.now()}`, { cache: "no-store" }).then((r) => r.text()).catch(() => "");
            const fm = frontmatter(md);
            return { file: f.name, sha: f.sha, title: fm.title || f.name, date: fm.date || f.name.slice(0, 10), type: (fm.type || "").toLowerCase(),
              verdict: /^\[\[/.test(fm.verdict || "") ? "" : (fm.verdict || "").toUpperCase(), todo: placeholders(md).length, schedule: fm.schedule || "" };
          }));
        }
      }
      if (!demo) api("ready").then((r) => { S.ready = !!r.ready; if (S.cur) drawEditor(); }).catch(() => { S.ready = false; });
    } catch (err) { S.err = err.message; S.list = []; }
    drawList();
  }

  function drawList() {
    const box = $("#bm-list"); if (!box) return;
    if (!S.list) { box.innerHTML = `<p class="muted small">Loading your drafts from GitHub…</p>`; return; }
    const isSched = (d) => !!parseWhen(d.schedule);
    const todo = S.list.filter((d) => d.todo > 0).length, sched = S.list.filter((d) => d.todo === 0 && isSched(d)).length, ready = S.list.length - todo - sched;
    const shown = S.list.filter((d) => S.filter === "all" || (S.filter === "todo" ? d.todo > 0 : S.filter === "sched" ? d.todo === 0 && isSched(d) : d.todo === 0 && !isSched(d)))
      .sort((a, b) => b.date.localeCompare(a.date));
    box.innerHTML = `
      <div class="seg bm-filter" role="radiogroup" aria-label="Show">
        <button type="button" role="radio" data-f="todo" aria-checked="${S.filter === "todo"}">To answer · ${todo}</button>
        <button type="button" role="radio" data-f="ready" aria-checked="${S.filter === "ready"}">Ready · ${ready}</button>
        <button type="button" role="radio" data-f="sched" aria-checked="${S.filter === "sched"}">Scheduled · ${sched}</button>
        <button type="button" role="radio" data-f="all" aria-checked="${S.filter === "all"}">All</button>
      </div>
      ${S.err ? `<p class="form-msg">${esc(S.err)}</p>` : ""}
      ${shown.length ? `<ul class="bm-items">${shown.map((d) => `<li class="bm-li"><button type="button" class="bm-trash" data-trash="${esc(d.file)}" aria-label="Throw away “${esc(d.title)}”" title="Throw away this draft">${TRASH}</button><button type="button" class="bm-item${S.cur?.file === d.file ? " on" : ""}" data-file="${esc(d.file)}">
          <span class="bm-meta">${esc(d.date)}${d.type ? ` · ${esc(d.type)}` : ""}${d.verdict ? ` <span class="bm-v v-${d.verdict.toLowerCase()}">${d.verdict}</span>` : ""}</span>
          <b>${esc(d.title)}</b>
          ${d.todo ? `<span class="bm-left">${d.todo} to fill in</span>` : isSched(d) ? `<span class="bm-left sched">${CLOCK} ${esc(fmtWhen(parseWhen(d.schedule)))}</span>` : `<span class="bm-left done">Ready to publish</span>`}</button></li>`).join("")}</ul>`
        : `<p class="muted small">${S.filter === "todo" ? "Nothing to answer. New drafts show up here after the daily writer runs." : S.filter === "sched" ? "Nothing scheduled. Open a ready draft and press Schedule." : "Nothing here yet."}</p>`}
      <button class="btn ghost sm" type="button" id="bm-refresh" style="margin-top:10px">Refresh</button>`;
  }

  // ---- one draft -----------------------------------------------------------------------------------
  async function open(file) {
    const meta = S.list?.find((d) => d.file === file); if (!meta) return;
    S.cur = { file, meta, md: "", sha: "", list: [], photos: [], noPhoto: false, loading: true, error: "" };
    drawList(); drawEditor();
    try {
      if (demo) { S.cur.md = demoMd(meta); S.cur.sha = "demo"; }
      else { const d = await fetchDraft(file); S.cur.md = b64ToText(d.base64); S.cur.sha = d.sha; }
      S.cur.list = placeholders(S.cur.md);
      const fm = frontmatter(S.cur.md);
      S.cur.verdict = VERDICTS.includes((fm.verdict || "").toUpperCase()) ? fm.verdict.toUpperCase() : "";
      S.cur.vline = /^\[\[/.test(fm.verdict_line || "") ? "" : (fm.verdict_line || "");
      S.cur.saved = lsGet(`tbd-bm:${file}`) || {};
      S.cur.date = S.cur.saved.__date || fm.date || "";
      S.cur.schedule = parseWhen(fm.schedule) ? String(fm.schedule).replace(/^["']|["']$/g, "") : "";
    } catch (err) { S.cur.error = err.message; }
    S.cur.loading = false;
    drawEditor();
    root.querySelector(".bm-editor")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function demoMd(meta) {
    if (meta.todo === 0) return `---\ntitle: ${meta.title}\ndate: ${meta.date}\nverdict: BUY\n---\n\nAll done.\n\n## My take\n\nWorth it.\n`;
    return demoDraft(meta.title).replace("The news, written up for you", "[[ADD YOUR HOOK: 2-3 sentences in your own words. Open with the most interesting fact.]]\n\n## How much does it cost?\n\n[[ADD YOUR ANSWER: Give the price and what's in the box.\nFacts you can use:\n- It's $499 for the Digital Edition. (Quartz)\n- It ships Dec. 18. (GamingBible)]]\n\nThe news, written up for you");
  }

  function slotHtml(p) {
    const id = `bm-${p.i}`;
    const val = S.cur.saved[keyOf(p)] ?? "";
    if (p.kind === "photo") return ""; // handled by the photos section
    if (p.kind === "verdict") return ""; // handled by the verdict box
    const q = p.inFrontmatter ? null : questionFor(S.cur.md, p.start);
    const { what, facts } = splitHint(p.hint);
    const title = p.name === "ANSWER" && q ? q : p.name === "TAKE" ? "My take" : p.label;
    const sub = p.name === "ANSWER" ? "" : q && p.name !== "TAKE" ? `<span class="muted small">Under “${esc(q)}”</span>` : "";
    const line = p.kind === "line";
    const input = line
      ? `<input class="in" id="${id}" data-i="${p.i}" maxlength="300" value="${esc(val)}" autocomplete="off">`
      : `<div class="wc-ed"><div class="wc-back" aria-hidden="true" data-back="${p.i}"></div><textarea class="in bm-ta wc-ta" id="${id}" data-i="${p.i}" rows="${p.name === "TAKE" || p.name === "HOOK" ? 4 : 5}" maxlength="6000" spellcheck="false">${esc(val)}</textarea></div>`;
    return `<div class="bm-slot${val.trim() ? " filled" : ""}${line ? "" : " has-wc"}" data-slot="${p.i}">
      <div class="bm-slot-main">
        <div class="bm-q"><label for="${id}">${esc(title)}</label>${sub}</div>
        ${what ? `<p class="bm-what">${esc(what)}</p>` : ""}
        ${facts.length ? `<details class="bm-facts"><summary>Facts you can use (${facts.length})</summary><ul>${facts.map((f) => `<li>${esc(f)}</li>`).join("")}</ul></details>` : ""}
        ${input}
        <div class="bm-count muted small" data-count="${p.i}">${words(val)} words</div>
      </div>
      ${line ? "" : `<aside class="wc-panel" data-panel="${p.i}" aria-live="polite"></aside>`}
    </div>`;
  }

  function photosHtml() {
    const c = S.cur;
    const slot = c.list.find((p) => p.kind === "photo");
    const secs = sections(c.md);
    const where = (ph) => `<select class="in bm-where" data-where="${ph.id}" aria-label="Where this photo goes">
        <option value="top" ${ph.where === "top" ? "selected" : ""}>Top of the post</option>
        ${secs.map((h) => `<option value="${esc(h)}" ${ph.where === h ? "selected" : ""}>Under: ${esc(h.length > 48 ? h.slice(0, 47) + "…" : h)}</option>`).join("")}</select>`;
    return `<section class="bm-box">
      <div class="bm-box-head"><h3>Photos</h3><span class="muted small">Up to ${MAX_PHOTOS} per save. Use your own shots, screenshots or the brand's press photos.</span></div>
      ${slot ? `<p class="bm-what">The first photo shows at the top of the post and on the homepage. Add more and pick the section each one goes under.</p>` : ""}
      <div class="bm-photos">
        ${c.photos.map((ph) => `<div class="bm-photo">
          <img src="${ph.url}" alt="">
          <div class="bm-photo-fields">
            <input class="in" data-alt="${ph.id}" value="${esc(ph.alt)}" maxlength="140" placeholder="What it shows (for Google and screen readers)">
            ${where(ph)}
            <label class="bm-cover"><input type="radio" name="bm-cover" data-cover="${ph.id}" ${c.cover === ph.id ? "checked" : ""}> Cover photo (homepage and link previews)</label>
            <button type="button" class="btn ghost sm" data-rm="${ph.id}">Remove</button>
          </div></div>`).join("")}
        ${c.photos.length < MAX_PHOTOS && !c.noPhoto ? `<label class="bm-drop"><input type="file" accept="image/*" multiple hidden id="bm-file"><span>＋ Add photos</span><span class="muted small">or drop them here</span></label>` : ""}
      </div>
      ${slot && !c.photos.length ? `<label class="bm-check"><input type="checkbox" id="bm-nophoto" ${c.noPhoto ? "checked" : ""}> No photo for this post</label>` : ""}
    </section>`;
  }


  // ---- Share to Flipboard: posts you published or scheduled from here, with a button to add each to the magazine ----
  const LIVE_KEY = "tbd-bm:live";
  const slugOf = (t) => String(t || "").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const liveList = () => (lsGet(LIVE_KEY) || []).filter((x) => x && x.url);
  function rememberLive(md, at) {
    const fm = frontmatter(md); const slug = fm.slug || slugOf(fm.title);
    if (!slug) return;
    const url = `https://techbydave.com/posts/${slug}.html`;
    const list = liveList().filter((x) => x.url !== url);
    list.unshift({ title: fm.title || slug, url, at, flipped: false });
    lsSet(LIVE_KEY, list.slice(0, 8));
  }
  function forgetLive(md) {
    const fm = frontmatter(md); const url = `https://techbydave.com/posts/${fm.slug || slugOf(fm.title)}.html`;
    lsSet(LIVE_KEY, liveList().filter((x) => x.url !== url));
  }
  // Posts that went live any other way (the 9am run, a schedule, another device) come in from the site's feed.
  let feedLoaded = false;
  async function loadFeed() {
    if (feedLoaded || demo) return; feedLoaded = true;
    try {
      const r = await fetch("https://techbydave.com/feed.xml", { cache: "no-store" }); if (!r.ok) return;
      const doc = new DOMParser().parseFromString(await r.text(), "application/xml");
      const cutoff = Date.now() - 30 * 864e5;
      const known = new Set(liveList().map((x) => x.url));
      const gone = new Set(lsGet(LIVE_KEY + ":hidden") || []);
      const add = [...doc.querySelectorAll("item")].map((it) => ({
        title: it.querySelector("title")?.textContent || "", url: it.querySelector("link")?.textContent || "",
        at: Date.parse(it.querySelector("pubDate")?.textContent || "") || 0, flipped: false,
      })).filter((x) => x.url && x.at > cutoff && !known.has(x.url) && !gone.has(x.url));
      if (!add.length) return;
      lsSet(LIVE_KEY, [...liveList(), ...add].sort((a, b) => b.at - a.at).slice(0, 8));
      if (!S.cur) drawEditor();
    } catch { /* offline: the list still shows posts published from here */ }
  }
  const flipUrl = (x) => `https://share.flipboard.com/bookmarklet/popout?v=2&title=${encodeURIComponent(x.title)}&url=${encodeURIComponent(x.url)}`;
  function liveHtml() {
    loadFeed();
    const list = liveList(); if (!list.length) return "";
    const now = Date.now();
    const row = (x) => {
      const live = now >= x.at;
      const mins = Math.max(1, Math.ceil((x.at - now) / 60000));
      const when = live ? (x.flipped ? "On Flipboard" : "Live") : mins <= 90 ? `Live in about ${mins} min` : `Goes live ${fmtWhen(new Date(x.at))}`;
      return `<li class="bm-flip-row${x.flipped ? " done" : ""}">
        <div><b>${esc(x.title)}</b><span class="muted small">${esc(when)}</span></div>
        <div class="bm-flip-btns">
          <a class="btn ghost sm" href="${esc(x.url)}" target="_blank" rel="noopener">View</a>
          ${live ? `<button type="button" class="btn sm bm-flip" data-flip="${esc(x.url)}">${x.flipped ? "Add again" : "Add to Flipboard"}</button>`
                 : `<button type="button" class="btn sm" disabled title="Flipboard needs the post to be live first.">Add to Flipboard</button>`}
          <button type="button" class="bm-flip-x" data-unflip="${esc(x.url)}" aria-label="Remove from this list" title="Remove from this list">×</button>
        </div></li>`;
    };
    return `<section class="bm-flipbox"><h3>Share to Flipboard</h3>
      <p class="muted small">New posts don't reach Flipboard on their own. Once a post is live, click Add to Flipboard, pick the TechByDave magazine and click Flip.</p>
      <ul>${list.map(row).join("")}</ul></section>`;
  }
  
  function drawEditor() {
    const box = $("#bm-editor"); if (!box) return;
    const c = S.cur;
    if (!c) { box.innerHTML = `${liveHtml()}<div class="bm-empty"><h3>Pick a draft</h3><p class="muted">Each draft from the daily writer opens here with its topic, its questions and a place for your photos.</p></div>`; return; }
    if (c.loading) { box.innerHTML = `<p class="muted">Loading the draft…</p>`; return; }
    if (c.error) { box.innerHTML = `<p class="form-msg">${esc(c.error)}</p>`; return; }
    const fm = frontmatter(c.md);
    const slots = c.list.filter((p) => p.kind !== "photo" && p.kind !== "verdict");
    const hasVerdict = c.list.some((p) => p.kind === "verdict") || "verdict" in fm;
    const gh = `https://github.com/${REPO}/edit/main/drafts/${encodeURIComponent(c.file)}`;
    box.innerHTML = `<div class="bm-editor">
      <header class="bm-head">
        <span class="bm-meta">${fm.type ? esc(fm.type) : "post"}${fm.tags ? ` · ${esc(fm.tags)}` : ""}</span>
        <h2>${esc(fm.title || c.meta.title)}</h2>
        ${fm.snippet && !/^\[\[/.test(fm.snippet) ? `<p class="muted">${esc(fm.snippet)}</p>` : ""}
        <div class="bm-date">
          <label for="bm-date">Date on the post</label>
          <input class="in" type="date" id="bm-date" value="${esc(c.schedule ? c.schedule.slice(0, 10) : (c.date || fm.date || ""))}" ${c.schedule ? "disabled" : `max="${today()}"`}>
          ${c.schedule ? "" : `<button type="button" class="btn ghost sm" id="bm-today">Today</button>`}
          <span class="muted small">${c.schedule ? "Set by the schedule: the post is dated the day it goes live." : "Shown on the post and the homepage. It goes live when you publish, whatever the date."}</span>
        </div>
        ${c.schedule ? `<div class="bm-sched-on">${CLOCK}<div><b>Scheduled for ${esc(fmtWhen(parseWhen(c.schedule)))}</b><span class="muted small">Toronto time. It goes live within about 15 minutes of then.</span></div>
          <span class="spacer"></span><button type="button" class="btn ghost sm" id="bm-sched-change" ${S.ready ? "" : "disabled"}>Change</button><button type="button" class="btn ghost sm" id="bm-unschedule" ${S.ready ? "" : "disabled"}>Unschedule</button></div>` : ""}
      </header>
      ${!S.ready ? `<div class="dr-setup"><b>One-time setup needed to save from here.</b> Add BLOG_GITHUB_TOKEN in Supabase (Edge Functions, then Secrets): a GitHub token for techbydave/techbydave with Contents and Actions set to “Read and write”. Until then, use <a href="${gh}" target="_blank" rel="noopener">Edit on GitHub</a>.</div>` : ""}
      ${hasVerdict ? `<section class="bm-box">
        <div class="bm-box-head"><h3>Verdict</h3><span class="muted small">The AI picked one. Change it if you disagree.</span></div>
        <div class="seg bm-verdict" role="radiogroup" aria-label="Verdict">${VERDICTS.map((v) => `<button type="button" role="radio" class="v-${v.toLowerCase()}" data-v="${v}" aria-checked="${c.verdict === v}">${v}</button>`).join("")}</div>
        <label class="field" style="margin-top:10px"><span>Verdict in one sentence</span><input class="in" id="bm-vline" maxlength="260" value="${esc(c.saved.__vline ?? c.vline)}"></label>
      </section>` : ""}
      ${photosHtml()}
      <section class="bm-box">
        <div class="bm-box-head"><h3>Questions</h3><span class="muted small">${slots.length ? `Answer in your own words. ${slots.length} to go.` : "All answered."}</span></div>
        ${slots.length ? slots.map(slotHtml).join("") : `<div class="dr-done"><b>✓ Every question is answered.</b> ${c.schedule ? `It goes live ${esc(fmtWhen(parseWhen(c.schedule)))}.` : "Publish it now, schedule it, or it goes live at the next 9:00am run."}</div>`}
      </section>
      <p class="form-msg" role="alert" id="bm-msg"></p>
      <div class="bm-bar">
        <span class="bm-progress" id="bm-progress"></span>
        <span class="spacer"></span>
        <button class="btn ghost sm bm-trash-btn" type="button" data-trash="${esc(c.file)}" ${S.ready ? "" : "disabled"}>${TRASH} Throw away</button>
        <a class="btn ghost sm" href="${gh}" target="_blank" rel="noopener">Edit on GitHub</a>
        <button class="btn ghost" type="button" id="bm-preview">Preview</button>
        <button class="btn ghost" type="button" id="bm-save" ${S.ready ? "" : "disabled"}>Save draft</button>
        <button class="btn ghost" type="button" id="bm-schedule" ${S.ready ? "" : "disabled"}>${CLOCK} ${c.schedule ? "Reschedule" : "Schedule"}</button>
        <button class="btn primary" type="button" id="bm-publish" ${S.ready ? "" : "disabled"}>${c.schedule ? "Publish now" : "Publish"}</button>
      </div>
      <dialog class="sheet bm-preview-dlg" id="bm-dlg"></dialog>
      <dialog class="sheet bm-sched-dlg" id="bm-sched"></dialog>
    </div>`;
    progress();
    c.wc = c.wc || {};
    root.querySelectorAll(".wc-ta").forEach((ta) => { syncBack(ta); autosize(ta); check(+ta.dataset.i, { soon: true }); });
  }

  // ---- writing check (the Grammarly-style panel) -------------------------------------------------
  function autosize(ta) { ta.style.height = "auto"; ta.style.height = `${Math.max(ta.scrollHeight + 2, 120)}px`; }
  // The underline layer sits behind the (transparent) textarea with the exact same box and font.
  function syncBack(ta) {
    const back = root.querySelector(`[data-back="${ta.dataset.i}"]`); if (!back) return;
    const cs = getComputedStyle(ta);
    for (const k of ["font", "fontSize", "fontFamily", "fontWeight", "lineHeight", "letterSpacing", "wordSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
      "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "borderRadius", "boxSizing", "textIndent", "tabSize"]) back.style[k] = cs[k];
    back.style.backgroundColor = cs.backgroundColor === "rgba(0, 0, 0, 0)" ? "" : cs.backgroundColor;
    ta.classList.add("wc-live");
  }

  function check(i, { soon = false } = {}) {
    const c = S.cur; if (!c) return;
    const ta = root.querySelector(`.wc-ta[data-i="${i}"]`); if (!ta) return;
    const st = c.wc[i] || (c.wc[i] = { lt: null, ltText: "", ignored: new Set(), busy: false, note: "" });
    const text = ta.value;
    const local = localIssues(text).map((x) => ({ ...x, _text: text.substr(x.offset, x.length) }));
    // Keep earlier spelling and grammar results that still match the text where they were found.
    const lt = (st.lt || []).filter((x) => text.substr(x.offset, x.length) === x._text);
    st.issues = mergeIssues(lt, local, st.ignored);
    const back = root.querySelector(`[data-back="${i}"]`);
    if (back) { back.innerHTML = highlightHtml(text, st.issues); back.scrollTop = ta.scrollTop; }
    drawPanel(i);
    clearTimeout(st.timer);
    if (text.trim().split(/\s+/).length >= 3 && text !== st.ltText) {
      st.timer = setTimeout(() => runLt(i), soon ? 300 : 1400);
    }
  }

  async function runLt(i) {
    const c = S.cur; const st = c?.wc[i]; const ta = root.querySelector(`.wc-ta[data-i="${i}"]`);
    if (!st || !ta) return;
    const text = ta.value;
    st.busy = true; st.note = ""; drawPanel(i);
    try {
      const res = await ltCheck(text);
      if (S.cur !== c) return;
      st.lt = res.map((x) => ({ ...x, _text: text.substr(x.offset, x.length) }));
      st.ltText = text;
    } catch (err) {
      st.note = err.message === "paused" || ltPaused() ? "Spelling and grammar checks are resting for a minute (free limit). Clarity tips still work." : "Couldn't reach the spelling checker. Clarity tips still work.";
    }
    st.busy = false;
    if (S.cur === c) check(i);
  }

  function drawPanel(i) {
    const panel = root.querySelector(`[data-panel="${i}"]`); const st = S.cur?.wc[i]; const ta = root.querySelector(`.wc-ta[data-i="${i}"]`);
    if (!panel || !st || !ta) return;
    const text = ta.value, issues = st.issues || [];
    const score = writingScore(text, issues), r = readability(text);
    const corr = issues.filter((x) => x.kind === "correctness").length, clar = issues.length - corr;
    if (!r || r.words < 4) { panel.innerHTML = `<div class="wc-empty"><b>Writing check</b><span>Start writing and I'll check spelling, grammar and clarity as you go.</span></div>`; return; }
    const ease = r.ease >= 60 ? "Easy to read" : r.ease >= 45 ? "Fairly easy" : "Hard to read";
    const tone = score >= 85 ? "good" : score >= 65 ? "ok" : "low";
    const ctx = (x) => {
      const a = Math.max(0, x.offset - 28), b = Math.min(text.length, x.offset + x.length + 28);
      const pre = (a > 0 ? "…" : "") + text.slice(a, x.offset), post = text.slice(x.offset + x.length, b) + (b < text.length ? "…" : "");
      const fix = x.replacements?.[0];
      return `${esc(pre)}<s>${esc(text.substr(x.offset, x.length))}</s>${fix != null && x.replacements.length ? `<ins>${esc(fix) || "(cut)"}</ins> ` : ""}${esc(post)}`;
    };
    const shown = issues.slice(0, 8);
    panel.innerHTML = `
      <div class="wc-top">
        <div class="wc-score wc-${tone}" style="--p:${score}"><b>${score}</b></div>
        <div class="wc-sum"><b>Writing score</b>
          <span><i class="wc-dot wc-correctness"></i>${corr} correctness · <i class="wc-dot wc-clarity"></i>${clar} clarity</span>
          <span class="muted">${ease} · grade ${r.grade} · ${r.perSentence} words per sentence</span></div>
      </div>
      ${st.busy ? `<p class="wc-note muted">Checking spelling and grammar…</p>` : st.note ? `<p class="wc-note">${esc(st.note)}</p>` : ""}
      ${issues.length ? `<ul class="wc-list">${shown.map((x) => `<li class="wc-card wc-${x.kind}" data-card="${esc(x.id)}">
          <span class="wc-kind">${esc(x.title)}</span>
          <p class="wc-ctx">${ctx(x)}</p>
          <p class="wc-msg">${esc(x.message)}</p>
          <div class="wc-acts">${(x.replacements || []).slice(0, 3).map((rpl, k) => `<button type="button" class="btn sm wc-fix" data-fix="${i}" data-id="${esc(x.id)}" data-k="${k}">${rpl === "" ? "Cut it" : esc(rpl)}</button>`).join("")}
            <button type="button" class="btn ghost sm" data-ignore="${i}" data-id="${esc(x.id)}">Ignore</button></div>
        </li>`).join("")}</ul>${issues.length > shown.length ? `<p class="muted small">…and ${issues.length - shown.length} more. Fix these first.</p>` : ""}`
      : st.busy ? "" : `<p class="wc-ok">✓ No issues found. Nice.</p>`}`;
  }

  function applyFix(i, id, k) {
    const st = S.cur?.wc[i]; const ta = root.querySelector(`.wc-ta[data-i="${i}"]`);
    const x = st?.issues?.find((y) => y.id === id); if (!x || !ta) return;
    const text = ta.value;
    if (text.substr(x.offset, x.length) !== x._text) { check(i); return; }
    let rpl = x.replacements[k] ?? "";
    let before = text.slice(0, x.offset), after = text.slice(x.offset + x.length);
    if (rpl === "") { // cutting: tidy the spaces and capitalise a new sentence start
      if (/\s$/.test(before) && /^\s/.test(after)) after = after.replace(/^\s+/, "");
      if (/(^|[.!?]\s+)$/.test(before)) after = after.replace(/^[a-z]/, (ch) => ch.toUpperCase());
    }
    ta.value = before + rpl + after;
    ta.focus(); ta.setSelectionRange(before.length + rpl.length, before.length + rpl.length);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  }

  // What the draft would look like with everything typed so far.
  function compose() {
    const c = S.cur;
    const answers = {};
    for (const p of c.list) {
      if (p.kind === "verdict") { if (c.verdict) answers[p.i] = { text: c.verdict }; continue; }
      if (p.kind === "photo") continue;
      const v = (c.saved[keyOf(p)] ?? "").trim();
      if (v) answers[p.i] = { text: v };
    }
    const cover = c.photos.find((ph) => ph.id === c.cover) || c.photos[0];
    const slot = c.list.find((p) => p.kind === "photo");
    if (slot) {
      if (cover && cover.where === "top") answers[slot.i] = { image: cover.name, alt: cover.alt || frontmatter(c.md).title };
      else if (c.noPhoto || cover) answers[slot.i] = { remove: true };
    }
    let md = fillDraft(c.md, answers);
    for (const ph of c.photos) {
      if (slot && ph === cover && ph.where === "top") continue; // already in the photo slot
      md = insertPhoto(md, ph.where, `![${(ph.alt || frontmatter(c.md).title || "Photo").replace(/[\[\]]/g, "")}](../images/${ph.name})`);
    }
    if (cover) md = setFrontmatter(md, "image", cover.name);
    if (c.schedule) { md = setFrontmatter(md, "schedule", c.schedule); md = setFrontmatter(md, "date", c.schedule.slice(0, 10)); }
    else { md = dropFrontmatter(md, "schedule"); if (c.date && /^\d{4}-\d{2}-\d{2}$/.test(c.date) && c.date !== frontmatter(md).date) md = setFrontmatter(md, "date", c.date); }
    if (c.verdict && !c.list.some((p) => p.kind === "verdict")) md = setFrontmatter(md, "verdict", c.verdict);
    const vline = (c.saved.__vline ?? c.vline).trim();
    if (vline && vline !== c.vline) md = setFrontmatter(md, "verdict_line", vline);
    return md.replace(/\n{3,}/g, "\n\n");
  }

  function progress() {
    const c = S.cur; if (!c?.list) return;
    const left = placeholders(compose()).length;
    const el = $("#bm-progress");
    if (el) el.textContent = left ? `${left} left before it can go live` : "Ready to publish";
    const pub = $("#bm-publish");
    if (pub) { pub.disabled = !S.ready || left > 0 || S.busy; pub.title = left ? "Answer every question (and add or skip the photo) to publish." : ""; }
    const sch = $("#bm-schedule");
    if (sch) { sch.disabled = !S.ready || left > 0 || S.busy; sch.title = left ? "Answer every question (and add or skip the photo) to schedule it." : "Pick a day and time for it to go live."; }
  }

  async function save(andPublish, how = "") {
    const c = S.cur; if (!c || S.busy) return;
    const msg = $("#bm-msg"); msg.textContent = "";
    const md = compose();
    if (md === c.md) { if (!andPublish) { toast("Nothing new to save."); return; } }
    const left = placeholders(md).length;
    if (andPublish && left) { msg.textContent = "Answer every question first."; return; }
    S.busy = true; progress();
    const btn = how ? ($(how === "unschedule" ? "#bm-unschedule" : "#bm-sched-yes") || $("#bm-schedule")) : $(andPublish ? "#bm-publish" : "#bm-save"); const label = btn.innerHTML;
    btn.textContent = "Saving…"; btn.disabled = true;
    try {
      if (!demo && md !== c.md) {
        const images = [];
        for (const ph of c.photos) images.push({ name: ph.name, base64: await jpegBase64(ph.file) });
        const r = await api("save", { path: `drafts/${c.file}`, sha: c.sha, content: md, images });
        c.sha = r.sha || c.sha;
      }
      // What's saved is now part of the draft: clear the local copies.
      for (const p of c.list) if ((c.saved[keyOf(p)] ?? "").trim()) delete c.saved[keyOf(p)];
      delete c.saved.__vline; delete c.saved.__date;
      lsSet(`tbd-bm:${c.file}`, Object.keys(c.saved).length ? c.saved : null);
      c.photos.forEach((ph) => URL.revokeObjectURL(ph.url));
      c.md = md; c.list = placeholders(md); c.photos = []; c.cover = null; c.noPhoto = false;
      c.vline = frontmatter(md).verdict_line || c.vline;
      c.meta.todo = c.list.length; c.meta.verdict = c.verdict || c.meta.verdict; c.meta.date = frontmatter(md).date || c.meta.date;
      if (andPublish) {
        btn.textContent = "Publishing…";
        if (!demo) await api("publish");
        rememberLive(md, Date.now() + 3 * 60000);
        toast("Publishing now. It'll be on techbydave.com in about 2 minutes. Add it to Flipboard from the list once it's live.");
        S.list = S.list.filter((d) => d.file !== c.file); S.cur = null;
      } else if (how === "schedule") {
        toast(`Scheduled for ${fmtWhen(parseWhen(c.schedule))}.`);
        rememberLive(md, parseWhen(c.schedule).getTime() + 20 * 60000);
        c.meta.schedule = c.schedule; $("#bm-sched")?.close();
      } else if (how === "unschedule") {
        toast("Unscheduled. It's back to ready to publish."); c.meta.schedule = ""; forgetLive(md);
      } else toast(c.list.length ? `Saved to GitHub. ${c.list.length} left.` : "Saved. It's ready to publish.");
      drawList(); drawEditor();
    } catch (err) {
      msg.textContent = err.message; btn.innerHTML = label; btn.disabled = false;
      if (how === "schedule") { c.schedule = S.prevSchedule ?? ""; const m2 = $("#bm-sched-msg"); if (m2) m2.textContent = err.message; }
      if (how === "unschedule") c.schedule = S.prevSchedule ?? c.schedule;
    } finally { S.busy = false; progress(); }
  }

  function preview() {
    const dlg = $("#bm-dlg"); const c = S.cur;
    const urls = Object.fromEntries(c.photos.map((ph) => [ph.name, ph.url]));
    const md = compose(); const fm = frontmatter(md);
    dlg.innerHTML = `<div class="sheet-head"><h2>${esc(fm.title)}</h2><button class="icon-btn" type="button" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <p class="muted small">${esc(fm.date || "")}</p>
      ${fm.verdict && VERDICTS.includes(fm.verdict.toUpperCase()) ? `<p><span class="bm-v v-${fm.verdict.toLowerCase()}">${esc(fm.verdict.toUpperCase())}</span> ${esc(fm.verdict_line || "")}</p>` : ""}
      <article class="bm-article">${mdToHtml(md, urls)}</article>`;
    dlg.showModal();
  }

  function addFiles(files) {
    const c = S.cur;
    const imgs = [...files].filter((f) => /^image\//.test(f.type));
    if (!imgs.length) { toast("Pick a photo (JPG, PNG or WebP).", true); return; }
    const room = MAX_PHOTOS - c.photos.length;
    if (imgs.length > room) toast(`Added ${room}. Save, then add the rest.`, true);
    for (const f of imgs.slice(0, room)) {
      const id = Math.random().toString(36).slice(2, 9);
      c.photos.push({ id, file: f, url: URL.createObjectURL(f), alt: "", where: c.photos.length ? (sections(c.md)[0] || "top") : "top",
        name: photoName(c.file, c.photos.length + 1) });
      if (!c.cover) c.cover = id;
    }
    keepScroll(drawEditor);
  }

  // ---- scheduling ---------------------------------------------------------------------------------
  function askSchedule() {
    const c = S.cur; if (!c) return;
    if (placeholders(compose()).length) { toast("Answer every question first.", true); return; }
    const now = new Date(), cur = parseWhen(c.schedule);
    const start = cur ? torontoParts(cur) : { d: addDays(today(), 1), t: "09:00" };
    // Quick picks: tomorrow, and the next Monday, Wednesday and Friday (the blog's posting days), all at 9 AM.
    const dow = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();
    const picks = [{ label: "Tomorrow, 9 AM", d: addDays(today(), 1) }];
    for (let k = 1, seen = 0; k <= 9 && seen < 3; k++) { const d = addDays(today(), k); if ([1, 3, 5].includes(dow(d)) && d !== picks[0].d) { picks.push({ label: "", d }); seen++; } }
    const dayLabel = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${d}T12:00:00Z`)).replace(/\./g, "");
    for (const p of picks) if (!p.label) p.label = `${dayLabel(p.d)}, 9 AM`;
    const dlg = $("#bm-sched");
    dlg.innerHTML = `<div class="sheet-head"><h2>Schedule this post</h2><button class="icon-btn" type="button" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <p class="muted">${esc(frontmatter(c.md).title || c.meta.title)}</p>
      <div class="bm-picks">${picks.map((p) => `<button type="button" class="btn ghost sm" data-pick="${p.d}">${esc(p.label)}</button>`).join("")}</div>
      <div class="bm-sched-row">
        <label class="field"><span>Day</span><input class="in" type="date" id="bm-sched-d" value="${start.d}" min="${today()}"></label>
        <label class="field"><span>Time (Toronto)</span><input class="in" type="time" id="bm-sched-t" value="${start.t}" step="900"></label>
      </div>
      <p class="bm-sched-sum" id="bm-sched-sum"></p>
      <p class="form-msg" id="bm-sched-msg"></p>
      <div class="sheet-actions"><span class="spacer"></span><button class="btn ghost" type="button" data-close>Cancel</button>
        <button class="btn primary" type="button" id="bm-sched-yes">${CLOCK} Schedule</button></div>`;
    dlg.showModal(); schedSummary();
  }
  function schedSummary() {
    const d = $("#bm-sched-d")?.value, t = $("#bm-sched-t")?.value, out = $("#bm-sched-sum"), yes = $("#bm-sched-yes");
    if (!out) return;
    const when = d && t ? new Date(torontoIso(d, t)) : null;
    const ok = when && when.getTime() > Date.now() + 5 * 60000;
    out.innerHTML = !when ? "Pick a day and a time." : ok ? `Goes live <b>${esc(fmtWhen(when))}</b>, dated ${esc(d)}.` : "Pick a time at least 5 minutes from now.";
    if (yes) yes.disabled = !ok || S.busy;
  }
  function confirmSchedule() {
    const c = S.cur; if (!c) return;
    const d = $("#bm-sched-d").value, t = $("#bm-sched-t").value;
    const iso = torontoIso(d, t);
    if (new Date(iso).getTime() <= Date.now() + 5 * 60000) { schedSummary(); return; }
    S.prevSchedule = c.schedule; c.schedule = iso; save(false, "schedule");
  }
  function unschedule() { const c = S.cur; if (!c) return; S.prevSchedule = c.schedule; c.schedule = ""; save(false, "unschedule"); }

  // ---- throwing a draft away ----------------------------------------------------------------------
  function askDiscard(file) {
    const d = S.list?.find((x) => x.file === file); if (!d) return;
    if (!S.ready) { toast("Saving from here isn't set up yet, so drafts can't be thrown away from here.", true); return; }
    const dlg = $("#bm-confirm");
    dlg.innerHTML = `<div class="sheet-head"><h2>Throw away this draft?</h2><button class="icon-btn" type="button" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <p><b>${esc(d.title)}</b></p>
      <p class="muted">It comes off your drafts list and won't be published. Anything you typed for it on this device is cleared too. GitHub keeps a copy in the repo's history if you ever need it back.</p>
      <p class="form-msg" id="bm-discard-msg"></p>
      <div class="sheet-actions"><span class="spacer"></span><button class="btn ghost" type="button" data-close>Keep it</button>
        <button class="btn danger" type="button" id="bm-discard-yes" data-file="${esc(file)}">${TRASH} Throw away</button></div>`;
    dlg.showModal();
  }

  async function discard(file) {
    const d = S.list?.find((x) => x.file === file); if (!d) return;
    const btn = $("#bm-discard-yes"); btn.disabled = true; btn.lastChild.textContent = " Throwing away…";
    try {
      // Use the newest version: the open draft's (after saves), else the list's.
      let sha = S.cur?.file === file && S.cur.sha ? S.cur.sha : d.sha;
      if (!demo) {
        if (!sha) sha = (await fetchDraft(file)).sha;
        await api("discard", { path: `drafts/${file}`, sha });
      }
      lsSet(`tbd-bm:${file}`, null);
      S.list = S.list.filter((x) => x.file !== file);
      if (S.cur?.file === file) S.cur = null;
      $("#bm-confirm").close();
      toast("Draft thrown away.");
      drawList(); drawEditor();
    } catch (err) {
      $("#bm-discard-msg").textContent = /404/.test(err.message) ? "It's already gone from GitHub. Refresh the list." : err.message;
      btn.disabled = false; btn.lastChild.textContent = " Throw away";
    }
  }

  function setDate(v) {
    const c = S.cur; if (!c || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    if (v > today()) { toast("Pick today or an earlier day. Posts go live when you publish.", true); const d = $("#bm-date"); if (d) d.value = c.date; return; }
    c.date = v; c.saved.__date = v; lsSet(`tbd-bm:${c.file}`, c.saved);
  }

  const keepScroll = (fn) => { const y = window.scrollY; fn(); window.scrollTo(0, y); };

  // ---- page shell and events -------------------------------------------------------------------
  root.innerHTML = `<div class="bm"><aside class="panel bm-side"><div class="panel-head"><h2>Drafts</h2></div><div id="bm-list"></div></aside>
    <div class="panel bm-main" id="bm-editor"></div></div><dialog class="sheet bm-confirm" id="bm-confirm"></dialog>`;
  drawEditor();

  setInterval(() => { if (!S.cur && root.querySelector(".bm-flipbox")) drawEditor(); }, 30000);
  root.addEventListener("click", (e) => {
    const t = e.target;
    const f = t.closest("[data-f]"); if (f) { S.filter = f.dataset.f; drawList(); return; }
    const tr = t.closest("[data-trash]"); if (tr) { askDiscard(tr.dataset.trash); return; }
    const yes = t.closest("#bm-discard-yes"); if (yes) { discard(yes.dataset.file); return; }
    const it = t.closest(".bm-item"); if (it) { open(it.dataset.file); return; }
    const fl = t.closest("[data-flip]");
    if (fl) {
      const x = liveList().find((y) => y.url === fl.dataset.flip); if (!x) return;
      window.open(flipUrl(x), "flipboard", "width=600,height=680,noopener");
      lsSet(LIVE_KEY, liveList().map((y) => y.url === x.url ? { ...y, flipped: true } : y)); drawEditor(); return;
    }
    const uf = t.closest("[data-unflip]");
    if (uf) {
      lsSet(LIVE_KEY, liveList().filter((y) => y.url !== uf.dataset.unflip));
      lsSet(LIVE_KEY + ":hidden", [...new Set([...(lsGet(LIVE_KEY + ":hidden") || []), uf.dataset.unflip])].slice(-50));
      drawEditor(); return;
    }
    if (t.closest("#bm-refresh")) { loadList(); return; }
    const v = t.closest("[data-v]"); if (v && S.cur) { S.cur.verdict = v.dataset.v; root.querySelectorAll("[data-v]").forEach((b) => b.setAttribute("aria-checked", String(b === v))); progress(); return; }
    const rm = t.closest("[data-rm]");
    if (rm && S.cur) {
      const ph = S.cur.photos.find((p) => p.id === rm.dataset.rm); if (ph) URL.revokeObjectURL(ph.url);
      S.cur.photos = S.cur.photos.filter((p) => p.id !== rm.dataset.rm);
      if (S.cur.cover === rm.dataset.rm) S.cur.cover = S.cur.photos[0]?.id ?? null;
      keepScroll(drawEditor); return;
    }
    const fx = t.closest("[data-fix]"); if (fx) { applyFix(+fx.dataset.fix, fx.dataset.id, +fx.dataset.k); return; }
    const ig = t.closest("[data-ignore]");
    if (ig && S.cur) { const i = +ig.dataset.ignore, st = S.cur.wc[i]; const x = st?.issues?.find((y) => y.id === ig.dataset.id); if (x) { st.ignored.add(keyFor(x)); check(i); } return; }
    if (t.closest("#bm-today")) { const d = $("#bm-date"); if (d) d.value = today(); setDate(today()); return; }
    if (t.closest("#bm-preview")) { preview(); return; }
    if (t.closest("#bm-save")) { save(false); return; }
    if (t.closest("#bm-publish")) { if (S.cur?.schedule) { S.prevSchedule = S.cur.schedule; S.cur.schedule = ""; } save(true); return; }
    if (t.closest("#bm-schedule") || t.closest("#bm-sched-change")) { askSchedule(); return; }
    if (t.closest("#bm-sched-yes")) { confirmSchedule(); return; }
    if (t.closest("#bm-unschedule")) { unschedule(); return; }
    const pk = t.closest("[data-pick]"); if (pk) { $("#bm-sched-d").value = pk.dataset.pick; $("#bm-sched-t").value = "09:00"; schedSummary(); return; }
    if (t.closest("[data-close]")) { t.closest("dialog")?.close(); }
  });
  root.addEventListener("input", (e) => {
    const t = e.target, c = S.cur; if (!c) return;
    if (t.dataset.i != null) {
      const p = c.list[+t.dataset.i]; if (!p) return;
      c.saved[keyOf(p)] = t.value; lsSet(`tbd-bm:${c.file}`, c.saved);
      const n = root.querySelector(`[data-count="${p.i}"]`); if (n) n.textContent = `${words(t.value)} words`;
      t.closest(".bm-slot")?.classList.toggle("filled", !!t.value.trim());
      if (t.classList.contains("wc-ta")) { autosize(t); check(p.i); }
      progress();
    }
    if (t.id === "bm-vline") { c.saved.__vline = t.value; lsSet(`tbd-bm:${c.file}`, c.saved); }
    if (t.id === "bm-date") setDate(t.value);
    if (t.id === "bm-sched-d" || t.id === "bm-sched-t") schedSummary();
    if (t.dataset.alt) { const ph = c.photos.find((p) => p.id === t.dataset.alt); if (ph) ph.alt = t.value; }
  });
  root.addEventListener("scroll", (e) => { const ta = e.target; if (ta.classList?.contains("wc-ta")) { const b = root.querySelector(`[data-back="${ta.dataset.i}"]`); if (b) b.scrollTop = ta.scrollTop; } }, true);
  root.addEventListener("mouseover", (e) => {
    const card = e.target.closest?.("[data-card]");
    root.querySelectorAll("mark.on").forEach((m) => m.classList.remove("on"));
    if (card) root.querySelector(`mark[data-id="${CSS.escape(card.dataset.card)}"]`)?.classList.add("on");
  });
  window.addEventListener("resize", () => root.querySelectorAll(".wc-ta").forEach((ta) => { syncBack(ta); autosize(ta); }));
  root.addEventListener("change", (e) => {
    const t = e.target, c = S.cur; if (!c) return;
    if (t.id === "bm-file" && t.files.length) addFiles(t.files);
    if (t.dataset.where) { const ph = c.photos.find((p) => p.id === t.dataset.where); if (ph) ph.where = t.value; progress(); }
    if (t.dataset.cover) { c.cover = t.dataset.cover; progress(); }
    if (t.id === "bm-nophoto") { c.noPhoto = t.checked; keepScroll(drawEditor); }
  });
  root.addEventListener("dragover", (e) => { if (e.target.closest(".bm-drop")) { e.preventDefault(); e.target.closest(".bm-drop").classList.add("over"); } });
  root.addEventListener("dragleave", (e) => e.target.closest(".bm-drop")?.classList.remove("over"));
  root.addEventListener("drop", (e) => { const d = e.target.closest(".bm-drop"); if (!d || !S.cur) return; e.preventDefault(); d.classList.remove("over"); addFiles(e.dataTransfer.files); });

  loadList();
  return { refresh: loadList };
}

export const BLOGMAKER_CSS = `
.bm{display:grid;grid-template-columns:minmax(240px,320px) 1fr;gap:18px;align-items:start}
@media (max-width:900px){.bm{grid-template-columns:1fr}}
.bm-side{position:sticky;top:16px;max-height:calc(100vh - 32px);overflow:auto}
@media (max-width:900px){.bm-side{position:static;max-height:none}}
.bm-filter{margin-bottom:12px;flex-wrap:wrap}
.bm-items{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.bm-li{position:relative}
.bm-li .bm-item{padding-right:44px}
.bm-trash{position:absolute;top:8px;right:8px;z-index:1;width:32px;height:32px;display:grid;place-items:center;border:0;border-radius:9px;background:transparent;color:var(--mute);cursor:pointer;opacity:.55}
.bm-trash:hover,.bm-trash:focus-visible{opacity:1;color:var(--bad);background:color-mix(in srgb,var(--bad) 12%,transparent)}
.bm-trash svg,.bm-trash-btn svg,.bm-confirm .btn svg{width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;vertical-align:-3px}
.bm-trash-btn:hover{color:var(--bad)}
.bm-confirm{max-width:460px;width:calc(100% - 24px)}
.btn.danger{background:var(--bad);border-color:var(--bad);color:#fff}
.bm-item{display:grid;gap:4px;width:100%;text-align:left;padding:12px 14px;border-radius:12px;border:1px solid var(--line);background:transparent;color:inherit;cursor:pointer;font:inherit}
.bm-item:hover{border-color:var(--line-2)}
.bm-item.on{border-color:var(--beacon);box-shadow:inset 0 0 0 1px var(--beacon)}
.bm-item b{font-size:.93rem;line-height:1.3}
.bm-meta{font-size:.78rem;color:var(--mute)}
.bm-left{font-size:.8rem;font-weight:700;color:var(--beacon)}
.bm-left.done{color:var(--good)}
.bm-left.sched{color:var(--ink);display:inline-flex;gap:5px;align-items:center}
.bm-left.sched svg,#bm-schedule svg,#bm-sched-yes svg,.bm-sched-on>svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;vertical-align:-3px;flex:none}
.bm-flipbox{margin-bottom:16px;padding:14px 16px;border:1px solid var(--line);border-radius:14px;background:var(--panel-2,rgba(127,127,127,.06))}
.bm-flipbox h3{margin:0 0 4px}
.bm-flipbox ul{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:8px}
.bm-flip-row{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between;padding:8px 0;border-top:1px solid var(--line)}
.bm-flip-row>div:first-child{display:grid;gap:2px;min-width:0;flex:1 1 220px}
.bm-flip-row.done b{opacity:.7}
.bm-flip-btns{display:flex;gap:6px;align-items:center}
.bm-flip-x{background:none;border:0;color:var(--mute,inherit);font-size:1.2rem;line-height:1;cursor:pointer;padding:4px 6px}
.bm-sched-on{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin-top:12px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--panel-2,rgba(127,127,127,.06))}
.bm-sched-on>div{display:flex;flex-direction:column} .bm-sched-on .spacer{flex:1}
.bm-sched-dlg{max-width:480px;width:calc(100% - 24px)}
.bm-picks{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 12px}
.bm-sched-row{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.bm-sched-sum{margin:10px 0 0}
.bm-v{display:inline-block;font-size:.7rem;font-weight:800;letter-spacing:.04em;padding:2px 7px;border-radius:99px;background:var(--panel-2)}
.bm-v.v-buy{color:var(--good)}.bm-v.v-wait{color:var(--beacon)}.bm-v.v-skip{color:var(--bad)}
.bm-empty{padding:40px 10px;text-align:center}
.bm-head h2{margin:4px 0 6px;font-size:1.5rem;line-height:1.2}
.bm-head p{margin:0}
.bm-date{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;margin-top:12px}
.bm-date label{font-weight:700;font-size:.9rem}
.bm-date .in{width:auto}
.bm-date .muted{flex-basis:100%}
.bm-box{margin-top:18px;padding-top:16px;border-top:1px solid var(--line)}
.bm-box-head{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline;margin-bottom:10px}
.bm-box-head h3{margin:0;font-size:1.05rem}
.bm-verdict .v-buy[aria-checked=true]{color:var(--good)}.bm-verdict .v-wait[aria-checked=true]{color:var(--beacon)}.bm-verdict .v-skip[aria-checked=true]{color:var(--bad)}
.bm-slot{padding:14px;border:1px solid var(--line);border-radius:14px;margin-bottom:12px}
.bm-slot.has-wc{display:grid;gap:14px}
@media (min-width:1180px){.bm-slot.has-wc{grid-template-columns:minmax(0,1fr) 300px;align-items:start}}
.bm-slot-main{min-width:0}
.wc-ed{display:grid;position:relative}
.wc-ed>*{grid-area:1/1;min-width:0}
.wc-back{white-space:pre-wrap;overflow-wrap:break-word;word-break:normal;overflow:hidden;color:transparent;border-style:solid;border-color:transparent;pointer-events:none;margin:0}
.wc-ta.wc-live{background:transparent!important;position:relative;z-index:1;overflow:hidden}
.wc-back mark{color:transparent;background:transparent;border-radius:2px;text-decoration-line:underline;text-decoration-style:wavy;text-decoration-thickness:1.5px;text-underline-offset:4px;text-decoration-skip-ink:none}
.wc-back mark.wc-correctness{text-decoration-color:#e5484d}
.wc-back mark.wc-clarity{text-decoration-color:#3b82f6}
.wc-back mark.on{background:color-mix(in srgb,#3b82f6 18%,transparent)}
.wc-back mark.wc-correctness.on{background:color-mix(in srgb,#e5484d 18%,transparent)}
.wc-panel{border:1px solid var(--line);border-radius:14px;padding:12px;font-size:.86rem;background:color-mix(in srgb,var(--panel-2) 60%,transparent)}
@media (min-width:1180px){.wc-panel{position:sticky;top:12px;max-height:70vh;overflow:auto}}
.wc-empty{display:grid;gap:4px;color:var(--mute)}.wc-empty b{color:var(--ink)}
.wc-top{display:flex;gap:12px;align-items:center}
.wc-score{--c:#2fbf71;flex:none;width:54px;height:54px;border-radius:50%;display:grid;place-items:center;background:conic-gradient(var(--c) calc(var(--p)*1%),color-mix(in srgb,var(--c) 15%,transparent) 0)}
.wc-score b{display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:var(--bg);font-size:1.05rem}
.wc-score.wc-ok{--c:#f5a524}.wc-score.wc-low{--c:#e5484d}
.wc-sum{display:grid;gap:2px;font-size:.8rem}.wc-sum b{font-size:.92rem}
.wc-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin:0 4px 0 0;vertical-align:0}
.wc-dot.wc-correctness{background:#e5484d}.wc-dot.wc-clarity{background:#3b82f6}
.wc-note{margin:10px 0 0;font-size:.8rem}
.wc-ok{margin:12px 0 2px;font-weight:700;color:var(--good)}
.wc-list{list-style:none;margin:12px 0 0;padding:0;display:grid;gap:8px}
.wc-card{border:1px solid var(--line);border-left:3px solid #3b82f6;border-radius:10px;padding:9px 10px;background:var(--bg)}
.wc-card.wc-correctness{border-left-color:#e5484d}
.wc-kind{font-size:.72rem;font-weight:800;letter-spacing:.03em;text-transform:uppercase;color:#3b82f6}
.wc-card.wc-correctness .wc-kind{color:#e5484d}
.wc-ctx{margin:4px 0;line-height:1.45}
.wc-ctx s{text-decoration-color:#e5484d;text-decoration-thickness:2px;color:var(--ink)}
.wc-ctx ins{text-decoration:none;font-weight:700;color:var(--good);margin-left:4px}
.wc-msg{margin:0 0 6px;color:var(--mute);font-size:.8rem;line-height:1.4}
.wc-acts{display:flex;flex-wrap:wrap;gap:6px}
.wc-fix{background:color-mix(in srgb,var(--good) 14%,transparent);border:1px solid color-mix(in srgb,var(--good) 40%,var(--line));color:inherit;font-weight:700}
.bm-slot.filled{border-color:color-mix(in srgb,var(--good) 45%,var(--line))}
.bm-q{display:flex;flex-direction:column;gap:2px;margin-bottom:6px}
.bm-q label{font-weight:750;font-size:1rem}
.bm-what{margin:0 0 8px;font-size:.88rem;color:var(--ink-soft,var(--mute))}
.bm-facts{margin:0 0 10px;font-size:.85rem}
.bm-facts summary{cursor:pointer;font-weight:650;color:var(--beacon)}
.bm-facts ul{margin:8px 0 0;padding-left:18px;display:grid;gap:4px;color:var(--mute)}
.bm-ta{width:100%;min-height:110px;resize:vertical;font:15px/1.55 var(--body)}
.bm-count{text-align:right;margin-top:4px}
.bm-photos{display:grid;gap:12px}
.bm-photo{display:grid;grid-template-columns:150px 1fr;gap:12px;align-items:start;padding:10px;border:1px solid var(--line);border-radius:14px}
@media (max-width:600px){.bm-photo{grid-template-columns:1fr}}
.bm-photo img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:10px;background:var(--panel-2)}
.bm-photo-fields{display:grid;gap:8px;justify-items:start}
.bm-photo-fields .in{width:100%}
.bm-cover,.bm-check{display:inline-flex;gap:8px;align-items:center;font-size:.86rem;font-weight:600}
.bm-cover input,.bm-check input{width:auto;margin:0}
.bm-check{margin-top:10px}
.bm-drop{display:grid;place-items:center;gap:4px;padding:26px;border:1.5px dashed var(--line-2);border-radius:14px;cursor:pointer;font-weight:700;text-align:center}
.bm-drop.over{border-color:var(--beacon);background:color-mix(in srgb,var(--beacon) 8%,transparent)}
.bm-bar{position:sticky;bottom:0;z-index:2;display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:18px -4px -4px;padding:12px 4px;background:var(--bg);border-top:1px solid var(--line)}
.bm-bar .spacer{flex:1}
.bm-progress{font-weight:700;font-size:.88rem}
.bm-preview-dlg{max-width:760px;width:calc(100% - 24px)}
.bm-article{font:16px/1.65 var(--body)}
.bm-article img{max-width:100%;border-radius:12px;margin:8px 0}
.bm-article h3{margin:22px 0 6px}
.bm-todo{background:color-mix(in srgb,var(--beacon) 25%,transparent);color:inherit;padding:2px 6px;border-radius:6px;font-weight:700;font-size:.85em}
`;
