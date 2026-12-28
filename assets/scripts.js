// Scripts: video scripts written by the blog repo's "Video scripts" job (video-scripts/ on GitHub).
// Five scripts every Monday for Monday to Friday, plus one for each blog post that goes live.
// Read straight from GitHub; the buttons start the job through the blog-drafts Edge Function.

import { REPO, SITE } from "./content.js";

const RAW = `https://raw.githubusercontent.com/${REPO}/main/video-scripts`;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
const todayName = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", weekday: "long" }).format(new Date());

const DEMO = (() => {
  const s = (day, title, fmt, verdict) => ({ day, title, format: fmt, length_seconds: 45, topic: title, verdict,
    hook: "The $199 Bose is the best headphone deal right now.",
    lines: [
      { time: "0-2s", say: "The $199 Bose is the best headphone deal right now.", on_screen: "$199 BOSE", shot: "Talking head, push in" },
      { time: "2-8s", say: "These are the QuietComfort 2nd Gen. They launched at $359.", on_screen: "Was $359", shot: "Product close-up" },
      { time: "8-20s", say: "Same noise cancelling as the Ultra for most people. Better battery than the Sonys.", on_screen: "24 hr battery", shot: "Side-by-side photo" },
      { time: "20-38s", say: "If you fly or commute, buy them at $219 or less. If you need spatial audio, wait.", on_screen: "BUY under $219", shot: "Talking head" },
      { time: "38-45s", say: "Full breakdown on techbydave.com. And yes, the $199 deal is still on.", on_screen: "techbydave.com", shot: "End card" },
    ],
    caption_keywords: ["$199", "Bose", "BUY"], title_options: ["Bose QC at $199: worth it?", "The best $199 headphones", "Skip the Ultra, buy these"],
    hashtags: ["techbydave", "bose", "headphones", "techdeals"], pinned_comment: "Would you pay $199 for these?", description: "The Bose QuietComfort (2nd Gen) is down to $199. Here's who should buy them.",
    post_slug: "bose-quietcomfort-headphones-2nd-gen-worth-199", sources: ["Bose", "Amazon"] });
  return {
    index: { weeks: [{ id: "2026-12-28", file: "week/2026-12-28.json", week_of: "2026-12-28" }], posts: [{ id: "bose", file: "posts/bose.json", post_title: "Bose QuietComfort Headphones (2nd Gen): Worth $199?", post_url: `${SITE}/posts/bose-quietcomfort-headphones-2nd-gen-worth-199.html`, made: "2026-12-28T09:00:00-05:00", titles: ["Bose QC at $199: worth it?"] }] },
    "week/2026-12-28.json": { week_of: "2026-12-28", scripts: [s("Monday", "Bose QC at $199: worth it?", "On-camera Short", "BUY"), s("Tuesday", "Pixel 11 Pro Fold: skip it", "Faceless Short", "SKIP"),
      s("Wednesday", "The $39 e-ink desk display", "On-camera Short", "BUY"), s("Thursday", "Starlink Mini 2 bundle", "Faceless Short", "WAIT"), s("Friday", "Best tech deals this weekend", "On-camera Short", "NONE")] },
    "posts/bose.json": { post_title: "Bose QuietComfort Headphones (2nd Gen): Worth $199?", scripts: [s(null, "Bose QC at $199: worth it?", "On-camera Short", "BUY")] },
  };
})();

export function createScripts({ root, toast, demo = false, endpoint, getToken, openInEditor }) {
  const S = { index: null, files: {}, tab: "week", week: null, day: null, post: null, err: "", busy: lsGet("tbd-scripts-busy", null), posts: null };
  const $ = (q) => root.querySelector(q);
  let pollTimer = null;

  async function api(action, body = {}) {
    const res = await fetch(endpoint, { method: "POST", headers: { Authorization: `Bearer ${await getToken()}`, "Content-Type": "application/json" }, body: JSON.stringify({ action, ...body }) });
    let data = {}; try { data = await res.json(); } catch { /* not JSON */ }
    if (res.status === 404 && !data.error) throw new Error("The blog-drafts function isn't deployed in Supabase yet.");
    if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status}).`);
    return data;
  }
  async function getJson(path) {
    if (demo) return DEMO[path];
    if (S.files[path]) return S.files[path];
    const r = await fetch(`${RAW}/${path}?t=${Date.now()}`, { cache: "no-store" });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`Couldn't load scripts from GitHub (${r.status}).`);
    return (S.files[path] = await r.json());
  }

  async function load(keep = true) {
    S.err = "";
    try {
      if (!keep) S.files = {};
      S.index = demo ? DEMO.index : (await getJson("index.json")) || { weeks: [], posts: [] };
      delete S.files["index.json"];
      if (!S.week && S.index.weeks[0]) S.week = S.index.weeks[0].file;
      if (!S.post && S.index.posts[0]) S.post = S.index.posts[0].file;
      if (S.week) await getJson(S.week);
      if (S.post) await getJson(S.post);
    } catch (err) { S.err = err.message; S.index = S.index || { weeks: [], posts: [] }; }
    draw();
  }

  // ---- drawing ------------------------------------------------------------------------------------
  function scriptHtml(s, key) {
    const filmed = lsGet("tbd-filmed", {})[key];
    const v = s.verdict && s.verdict !== "NONE" ? `<span class="sc-v v-${s.verdict.toLowerCase()}">${esc(s.verdict)}</span>` : "";
    return `<article class="sc-card" data-key="${esc(key)}">
      <header class="sc-head">
        <div><span class="sc-meta">${s.day ? `${esc(s.day)} · ` : ""}${esc(s.format)} · ~${Number(s.length_seconds) || 45}s ${v}</span>
          <h2>${esc(s.title)}</h2></div>
        <label class="sc-filmed"><input type="checkbox" data-filmed="${esc(key)}" ${filmed ? "checked" : ""}> Filmed</label>
      </header>
      <div class="sc-hook"><span>Hook · first 1.5 seconds</span><p>${esc(s.hook)}</p></div>
      <div class="sc-actions">
        <button class="btn primary sm" type="button" data-prompter>Teleprompter</button>
        <button class="btn ghost sm" type="button" data-copy="say">Copy what to say</button>
        <button class="btn ghost sm" type="button" data-copy="all">Copy everything</button>
        ${openInEditor ? `<button class="btn ghost sm" type="button" data-to-editor>Edit the video</button>` : ""}
        ${s.post_slug ? `<a class="btn ghost sm" href="${SITE}/posts/${esc(s.post_slug)}.html" target="_blank" rel="noopener">Blog post</a>` : ""}
      </div>
      <div class="sc-table" role="table" aria-label="Script">
        <div class="sc-row sc-th" role="row"><span role="columnheader">Time</span><span role="columnheader">Say</span><span role="columnheader">On screen</span><span role="columnheader">Shot</span></div>
        ${(s.lines || []).map((l) => `<div class="sc-row" role="row"><span class="sc-t" role="cell">${esc(l.time)}</span><span class="sc-say" role="cell">${esc(l.say)}</span><span class="sc-os" role="cell">${l.on_screen ? `<b>${esc(l.on_screen)}</b>` : ""}</span><span class="sc-shot" role="cell">${esc(l.shot)}</span></div>`).join("")}
      </div>
      <div class="sc-grid">
        <section><h3>Title options</h3><ul class="sc-titles">${(s.title_options || []).map((t) => `<li><span>${esc(t)}</span><button type="button" class="linkish" data-copy-text="${esc(t)}">Copy</button></li>`).join("")}</ul></section>
        <section><h3>Caption keywords</h3><p class="sc-chips">${(s.caption_keywords || []).map((k) => `<span>${esc(k)}</span>`).join("")}</p>
          <h3>Hashtags</h3><p class="sc-tags">${(s.hashtags || []).map((h) => `#${esc(String(h).replace(/^#/, ""))}`).join(" ")} <button type="button" class="linkish" data-copy-text="${esc((s.hashtags || []).map((h) => "#" + String(h).replace(/^#/, "")).join(" "))}">Copy</button></p></section>
        <section><h3>Pinned comment</h3><p>${esc(s.pinned_comment)} <button type="button" class="linkish" data-copy-text="${esc(s.pinned_comment)}">Copy</button></p>
          <h3>Description</h3><p>${esc(s.description)} <button type="button" class="linkish" data-copy-text="${esc(s.description)}">Copy</button></p></section>
      </div>
      ${(s.sources || []).length ? `<p class="muted small sc-src">Sources: ${(s.sources || []).map(esc).join(" · ")}</p>` : ""}
    </article>`;
  }

  function current() {
    if (S.tab === "week") {
      const wk = S.files[S.week] || (demo && DEMO[S.week]);
      if (!wk) return null;
      const list = wk.scripts || [];
      const day = S.day || (list.find((x) => x.day === todayName()) ? todayName() : list[0]?.day);
      S.day = day;
      const i = Math.max(0, list.findIndex((x) => x.day === day));
      return { s: list[i], key: `${S.week}#${i}`, list };
    }
    const p = S.files[S.post] || (demo && DEMO[S.post]);
    return p ? { s: p.scripts?.[0], key: S.post } : null;
  }

  function draw() {
    const busy = S.busy && Date.now() - S.busy.at < 8 * 60_000 ? S.busy : null;
    const weeks = S.index?.weeks || [], posts = S.index?.posts || [];
    const cur = current();
    const wk = S.files[S.week] || (demo && DEMO[S.week]);
    root.innerHTML = `<div class="sc">
      <div class="sc-top">
        <div class="seg" role="tablist" aria-label="Scripts">
          <button type="button" role="tab" data-tab="week" aria-selected="${S.tab === "week"}" aria-checked="${S.tab === "week"}">This week · Mon to Fri</button>
          <button type="button" role="tab" data-tab="post" aria-selected="${S.tab === "post"}" aria-checked="${S.tab === "post"}">From your posts · ${posts.length}</button>
        </div>
        <span class="spacer"></span>
        ${S.tab === "week"
          ? `${weeks.length > 1 ? `<select class="in sc-sel" data-pick-week aria-label="Week">${weeks.map((w) => `<option value="${esc(w.file)}" ${w.file === S.week ? "selected" : ""}>Week of ${esc(fmtDay(w.week_of))}</option>`).join("")}</select>` : ""}
             <button class="btn ghost sm" type="button" data-make="week" ${busy ? "disabled" : ""}>${weeks.length ? "Remake this week's" : "Make this week's scripts"}</button>`
          : `<select class="in sc-sel" data-post-src aria-label="Blog post"><option value="">Pick a post…</option>${(S.posts || []).map((p) => `<option value="${esc(p.slug)}">${esc(p.t)}</option>`).join("")}</select>
             <button class="btn ghost sm" type="button" data-make="post" ${busy ? "disabled" : ""}>Make a script</button>`}
      </div>
      ${busy ? `<div class="sc-busy"><span class="sc-spin" aria-hidden="true"></span> Writing ${busy.mode === "week" ? "this week's five scripts" : "the script"}… this usually takes 1 to 3 minutes. This page checks every 20 seconds.</div>` : ""}
      ${S.err ? `<p class="form-msg">${esc(S.err)}</p>` : ""}
      ${S.tab === "week" && wk ? `<div class="sc-days" role="tablist" aria-label="Day">${(wk.scripts || []).map((x) => `<button type="button" role="tab" data-day="${esc(x.day)}" aria-selected="${x.day === S.day}" class="${lsGet("tbd-filmed", {})[`${S.week}#${(wk.scripts || []).indexOf(x)}`] ? "done" : ""}"><b>${esc((x.day || "").slice(0, 3))}</b><span>${esc(x.title)}</span></button>`).join("")}</div>` : ""}
      ${S.tab === "post" && posts.length ? `<div class="sc-postlist">${posts.slice(0, 20).map((p) => `<button type="button" data-post="${esc(p.file)}" aria-selected="${p.file === S.post}"><b>${esc(p.post_title || p.id)}</b><span class="muted small">${esc(fmtDay((p.made || "").slice(0, 10)))}</span></button>`).join("")}</div>` : ""}
      ${cur?.s ? scriptHtml(cur.s, cur.key) : `<div class="sc-empty panel"><h3>${S.tab === "week" ? "No scripts for this week yet" : "No post scripts yet"}</h3>
        <p class="muted">${S.tab === "week" ? "Every Monday at 5am, five scripts for Monday to Friday show up here, written from the week's biggest tech stories. Make this week's now with the button above." : "Each time a blog post goes live, a script for it shows up here. You can also pick any post above and make one now."}</p></div>`}
      <dialog class="sc-prompter" id="sc-prompter"></dialog>
    </div>`;
  }

  const fmtDay = (d) => { const t = new Date(`${d}T12:00:00`); return isNaN(t) ? d : t.toLocaleDateString("en-CA", { month: "short", day: "numeric" }); };

  // ---- teleprompter ---------------------------------------------------------------------------------
  function prompter(s) {
    const dlg = $("#sc-prompter");
    let speed = lsGet("tbd-prompter-speed", 40), mirror = false, playing = false, raf = 0, last = 0;
    dlg.innerHTML = `<div class="tp-bar"><button class="btn sm" type="button" data-tp="play">Start</button>
        <label>Speed <input type="range" min="10" max="120" value="${speed}" data-tp="speed"></label>
        <label><input type="checkbox" data-tp="mirror"> Mirror</label>
        <span class="muted small">Space: start/stop · ↑↓: speed · Esc: close</span><span class="spacer"></span>
        <button class="btn ghost sm" type="button" data-tp="close">Close</button></div>
      <div class="tp-scroll"><div class="tp-text">${(s.lines || []).map((l) => `<p>${esc(l.say)}</p>`).join("")}<p class="tp-end">· end ·</p></div></div>`;
    const box = dlg.querySelector(".tp-scroll"), text = dlg.querySelector(".tp-text");
    const step = (t) => { if (!playing) return; const dt = last ? (t - last) / 1000 : 0; last = t; box.scrollTop += speed * dt; raf = requestAnimationFrame(step); };
    const toggle = () => { playing = !playing; last = 0; dlg.querySelector('[data-tp="play"]').textContent = playing ? "Stop" : "Start"; if (playing) raf = requestAnimationFrame(step); else cancelAnimationFrame(raf); };
    dlg.onclick = (e) => {
      const b = e.target.closest("[data-tp]"); if (!b) return;
      if (b.dataset.tp === "play") toggle();
      if (b.dataset.tp === "close") dlg.close();
    };
    dlg.oninput = (e) => {
      if (e.target.dataset.tp === "speed") { speed = +e.target.value; lsSet("tbd-prompter-speed", speed); }
      if (e.target.dataset.tp === "mirror") { mirror = e.target.checked; text.style.transform = mirror ? "scaleX(-1)" : ""; }
    };
    dlg.onkeydown = (e) => {
      if (e.key === " ") { e.preventDefault(); toggle(); }
      if (e.key === "ArrowUp") { speed = Math.min(160, speed + 8); dlg.querySelector('[data-tp="speed"]').value = speed; }
      if (e.key === "ArrowDown") { speed = Math.max(8, speed - 8); dlg.querySelector('[data-tp="speed"]').value = speed; }
    };
    dlg.onclose = () => { playing = false; cancelAnimationFrame(raf); };
    dlg.showModal(); box.scrollTop = 0;
  }

  // ---- making scripts --------------------------------------------------------------------------------
  async function make(mode) {
    let slug = "";
    if (mode === "post") { slug = $("[data-post-src]")?.value || ""; if (!slug) { toast("Pick a post first.", true); return; } }
    try {
      if (!demo) await api("scripts", { mode, slug, force: mode === "week" });
      S.busy = { mode, at: Date.now(), before: JSON.stringify(S.index) };
      lsSet("tbd-scripts-busy", S.busy);
      toast(mode === "week" ? "Writing this week's scripts…" : "Writing the script…");
      draw(); poll();
      if (demo) setTimeout(() => { S.busy = null; lsSet("tbd-scripts-busy", null); draw(); toast("Scripts ready."); }, 1500);
    } catch (err) { toast(err.message, true); }
  }
  function poll() {
    clearTimeout(pollTimer);
    if (!S.busy || demo) return;
    pollTimer = setTimeout(async () => {
      const before = S.busy.before;
      S.files = {};
      const idx = await fetch(`${RAW}/index.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
      if (idx && JSON.stringify(idx) !== before) {
        S.busy = null; lsSet("tbd-scripts-busy", null); S.week = idx.weeks[0]?.file || null; S.post = idx.posts[0]?.file || null;
        await load(false); toast("New scripts are ready."); return;
      }
      if (Date.now() - S.busy.at > 8 * 60_000) { S.busy = null; lsSet("tbd-scripts-busy", null); draw(); toast("The scripts job is taking long. Check the Actions tab on GitHub.", true); return; }
      poll();
    }, 20_000);
  }

  async function loadPostList() {
    if (S.posts) return;
    try { S.posts = (await fetch(`${SITE}/search.json`).then((r) => r.json())).slice(0, 40).map((p) => ({ t: p.t, slug: (p.u || "").replace(/^posts\//, "").replace(/\.html$/, "") })); }
    catch { S.posts = []; }
    if (S.tab === "post") draw();
  }

  const copy = async (text) => { try { await navigator.clipboard.writeText(text); toast("Copied."); } catch { toast("Couldn't copy. Select the text instead.", true); } };

  root.addEventListener("click", async (e) => {
    const t = e.target;
    const tab = t.closest("[data-tab]"); if (tab) { S.tab = tab.dataset.tab; if (S.tab === "post") loadPostList(); draw(); return; }
    const d = t.closest("[data-day]"); if (d) { S.day = d.dataset.day; draw(); return; }
    const p = t.closest("[data-post]"); if (p) { S.post = p.dataset.post; await getJson(S.post).catch(() => null); draw(); return; }
    const mk = t.closest("[data-make]"); if (mk) { make(mk.dataset.make); return; }
    const cur = current();
    if (t.closest("[data-prompter]") && cur?.s) { prompter(cur.s); return; }
    const cp = t.closest("[data-copy]");
    if (cp && cur?.s) {
      const s = cur.s;
      copy(cp.dataset.copy === "say" ? (s.lines || []).map((l) => l.say).join("\n")
        : [s.title, `Hook: ${s.hook}`, "", ...(s.lines || []).map((l) => `[${l.time}] ${l.say}${l.on_screen ? `  (on screen: ${l.on_screen})` : ""}${l.shot ? `  (shot: ${l.shot})` : ""}`), "",
          `Titles: ${(s.title_options || []).join(" | ")}`, `Hashtags: ${(s.hashtags || []).map((h) => "#" + h).join(" ")}`, `Pinned comment: ${s.pinned_comment}`, `Description: ${s.description}`].join("\n"));
      return;
    }
    const ct = t.closest("[data-copy-text]"); if (ct) { copy(ct.dataset.copyText); return; }
    if (t.closest("[data-to-editor]") && cur?.s) openInEditor?.(cur.s);
  });
  root.addEventListener("change", async (e) => {
    const t = e.target;
    if (t.dataset.filmed) { const f = lsGet("tbd-filmed", {}); if (t.checked) f[t.dataset.filmed] = Date.now(); else delete f[t.dataset.filmed]; lsSet("tbd-filmed", f); draw(); }
    if (t.matches("[data-pick-week]")) { S.week = t.value; S.day = null; await getJson(S.week).catch(() => null); draw(); }
  });

  load(); if (S.busy) poll();
  return { refresh: () => load(false) };
}

export const SCRIPTS_CSS = `
.sc{display:grid;gap:14px}
.sc-top{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.sc-top .spacer{flex:1}
.sc-sel{width:auto;max-width:320px}
.sc-busy{display:flex;gap:10px;align-items:center;padding:12px 14px;border-radius:12px;font-size:.9rem;background:color-mix(in srgb,var(--beacon) 10%,transparent);border:1px solid color-mix(in srgb,var(--beacon) 35%,var(--line))}
.sc-spin{width:16px;height:16px;border-radius:50%;border:2px solid color-mix(in srgb,var(--beacon) 30%,transparent);border-top-color:var(--beacon);animation:scspin .8s linear infinite}
@keyframes scspin{to{transform:rotate(360deg)}}
.sc-days{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}
@media (max-width:760px){.sc-days{grid-template-columns:repeat(5,minmax(120px,1fr));overflow-x:auto}}
.sc-days button,.sc-postlist button{display:grid;gap:4px;text-align:left;padding:10px 12px;border-radius:12px;border:1px solid var(--line);background:var(--panel);color:inherit;font:inherit;cursor:pointer;min-width:0}
.sc-days button b{font-size:.78rem;letter-spacing:.04em;text-transform:uppercase;color:var(--mute)}
.sc-days button span{font-size:.86rem;font-weight:650;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.sc-days button[aria-selected=true],.sc-postlist button[aria-selected=true]{border-color:var(--beacon);box-shadow:inset 0 0 0 1px var(--beacon)}
.sc-days button.done b::after{content:" ✓";color:var(--good)}
.sc-postlist{display:flex;gap:8px;overflow-x:auto;padding-bottom:4px}
.sc-postlist button{flex:0 0 240px}
.sc-card{background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:20px;display:grid;gap:16px}
.sc-head{display:flex;gap:12px;align-items:flex-start;justify-content:space-between}
.sc-head h2{margin:4px 0 0;font-size:1.4rem;line-height:1.2}
.sc-meta{font-size:.8rem;color:var(--mute)}
.sc-v{display:inline-block;margin-left:4px;font-size:.7rem;font-weight:800;padding:2px 8px;border-radius:99px;background:var(--panel-2)}
.sc-v.v-buy{color:var(--good)}.sc-v.v-wait{color:var(--beacon)}.sc-v.v-skip{color:var(--bad)}
.sc-filmed{display:inline-flex;gap:6px;align-items:center;font-weight:650;font-size:.86rem;white-space:nowrap}
.sc-filmed input{width:auto;margin:0}
.sc-hook{padding:14px 16px;border-radius:14px;background:color-mix(in srgb,var(--beacon) 9%,transparent);border:1px solid color-mix(in srgb,var(--beacon) 30%,var(--line))}
.sc-hook span{font-size:.74rem;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:var(--beacon)}
.sc-hook p{margin:4px 0 0;font-size:1.15rem;font-weight:700;line-height:1.35}
.sc-actions{display:flex;flex-wrap:wrap;gap:8px}
.sc-table{display:grid;border:1px solid var(--line);border-radius:14px;overflow:hidden}
.sc-row{display:grid;grid-template-columns:70px minmax(0,2.4fr) minmax(0,1fr) minmax(0,1.2fr);gap:12px;padding:10px 14px;border-top:1px solid var(--line);font-size:.9rem;line-height:1.45}
.sc-row:first-child{border-top:0}
.sc-th{background:var(--panel-2);font-size:.74rem;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:var(--mute)}
.sc-t{color:var(--mute);font-variant-numeric:tabular-nums}
.sc-say{font-weight:550}
.sc-os b{display:inline-block;padding:2px 8px;border-radius:6px;background:#0a1124;color:#fff;font-size:.8rem}
.sc-shot{color:var(--mute);font-size:.84rem}
@media (max-width:760px){.sc-row{grid-template-columns:56px 1fr}.sc-os,.sc-shot{grid-column:2}.sc-th span:nth-child(n+3){display:none}}
.sc-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}
@media (max-width:980px){.sc-grid{grid-template-columns:1fr}}
.sc-grid h3{margin:0 0 6px;font-size:.82rem;letter-spacing:.03em;text-transform:uppercase;color:var(--mute)}
.sc-grid h3:not(:first-child){margin-top:14px}
.sc-grid p{margin:0;font-size:.9rem;line-height:1.5}
.sc-titles{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.sc-titles li{display:flex;gap:8px;justify-content:space-between;font-size:.9rem;font-weight:600}
.sc-chips span{display:inline-block;margin:0 6px 6px 0;padding:3px 9px;border-radius:99px;background:var(--panel-2);font-size:.8rem;font-weight:700}
.sc-empty{padding:34px;text-align:center}
.sc-prompter{width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#000;color:#fff}
.sc-prompter::backdrop{background:#000}
.tp-bar{position:sticky;top:0;display:flex;flex-wrap:wrap;gap:14px;align-items:center;padding:12px 20px;background:#0a1124;font-size:.9rem}
.tp-bar label{display:inline-flex;gap:8px;align-items:center}
.tp-bar input[type=checkbox]{width:auto}
.tp-bar .spacer{flex:1}
.tp-scroll{height:calc(100vh - 60px);overflow-y:auto;scrollbar-width:none}
.tp-text{max-width:900px;margin:0 auto;padding:40vh 24px 60vh;font:700 clamp(30px,5vw,56px)/1.35 var(--display,system-ui)}
.tp-text p{margin:0 0 .8em}
.tp-end{color:#6b7689;text-align:center;font-size:.5em}
`;
