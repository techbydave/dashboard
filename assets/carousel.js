// Carousel maker: paste a techbydave.com post link (or pick a recent post) and get Instagram/TikTok/LinkedIn
// carousel slides in the TechByDave look (navy + lunar silver, Plus Jakarta Sans + Literata).
// Everything happens in the browser: the post is read from techbydave.com, slides are drawn as HTML at
// 1080 x 1350 and exported with html2canvas (PNG zip) or jsPDF (one PDF for LinkedIn).

const SITE = "https://techbydave.com";
const W = 1080, H = 1350;
const MAX_POINTS = 4;
const VERDICT = { BUY: { word: "Worth it", color: "#2fbf71", ink: "#06140c" }, WAIT: { word: "Wait", color: "#c6ccd6", ink: "#0a1124" }, SKIP: { word: "Skip", color: "#ef5a5a", ink: "#1a0606" } };
const SKIP_SECTIONS = /^(my take|keep reading|sources|related|more on)/i;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const clip = (s, n) => { s = clean(s); if (s.length <= n) return s; const cut = s.slice(0, n); const i = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(", "), cut.lastIndexOf(" ")); return cut.slice(0, i > n * 0.6 ? i : n).replace(/[,.;:\s]+$/, "") + "…"; };
// Splits on . ! ? followed by a space and a capital, so "6.5-inch" and "$1,899." mid-number stay whole.
const sentences = (s) => clean(s).split(/(?<=[.!?])\s+(?=[A-Z0-9"“'(])/).map((x) => x.trim()).filter(Boolean);

// ---------- reading a post ----------
export function postUrl(input) {
  const raw = clean(input);
  if (!raw) return null;
  let u;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : (raw.startsWith("posts/") ? `${SITE}/${raw}` : `https://${raw}`)); } catch { return null; }
  if (!/(^|\.)techbydave\.com$/i.test(u.hostname) && u.hostname !== "localhost") return null;
  if (!/\/posts\/[^/]+\.html$/i.test(u.pathname)) return null;
  return `${SITE}${u.pathname}`;
}

export function parsePost(html, url) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const abs = (src) => { try { return new URL(src, url).href; } catch { return ""; } };
  const title = clean(doc.querySelector(".post-title")?.textContent || doc.querySelector("h1")?.textContent || doc.title);
  const vRaw = clean(doc.querySelector(".verdict .vpill.on")?.textContent || doc.querySelector(".side-verdict b")?.textContent).toUpperCase();
  const verdict = VERDICT[vRaw] ? vRaw : "";
  const vline = clean(doc.querySelector(".verdict .v-line")?.textContent);
  const heroImg = doc.querySelector(".post-hero img");
  const image = abs(heroImg?.getAttribute("src") || doc.querySelector('meta[property="og:image"]')?.getAttribute("content") || "");
  const body = doc.querySelector(".post-body");
  const sections = []; let cur = null; let take = "";
  for (const el of body ? [...body.children] : []) {
    if (el.tagName === "H2") { cur = { title: clean(el.textContent), els: [] }; sections.push(cur); continue; }
    if (cur) cur.els.push(el);
  }
  const points = [];
  for (const s of sections) {
    if (/^my take/i.test(s.title)) {
      const p = s.els.find((e) => e.tagName === "P" && !/^sources:/i.test(clean(e.textContent)));
      if (p) { const ss = sentences(p.textContent); take = ss[0]?.length > 260 ? clip(ss[0], 260) : ss.slice(0, 2).join(" ").length <= 300 ? ss.slice(0, 2).join(" ") : ss[0]; }
      continue;
    }
    if (SKIP_SECTIONS.test(s.title)) continue;
    const firstSentence = (t, n) => { const f = sentences(t)[0] ?? clean(t); return f.length <= n ? f : clip(f, n); };
    const lis = s.els.flatMap((e) => (e.tagName === "UL" || e.tagName === "OL") ? [...e.querySelectorAll(":scope > li")] : []).map((li) => firstSentence(li.textContent, 120)).filter(Boolean);
    let lines = lis.slice(0, 3);
    if (!lines.length) {
      const p = s.els.find((e) => e.tagName === "P" && clean(e.textContent).length > 30);
      if (p) lines = sentences(p.textContent).slice(0, 2).map((x) => x.length <= 150 ? x : clip(x, 150));
    }
    if (lines.length) points.push({ title: s.title, lines });
  }
  return { url, title, verdict, vline, image, points: points.slice(0, MAX_POINTS), take };
}

export function slidesFor(post) {
  const out = [{ type: "cover", title: post.title, verdict: post.verdict, image: post.image, photo: !!post.image }];
  for (const p of post.points) out.push({ type: "point", title: p.title, lines: p.lines });
  if (post.verdict || post.vline) out.push({ type: "verdict", verdict: post.verdict || "WAIT", text: post.vline || "" });
  if (post.take) out.push({ type: "take", title: "My take", text: post.take });
  out.push({ type: "cta", title: "Read the full verdict", text: "techbydave.com", sub: "Link in bio. New verdicts every week." });
  return out;
}

export function captionFor(post, tags = "") {
  const v = VERDICT[post.verdict];
  const words = clean(tags).split(/[,\s]+/).map((t) => t.replace(/[^a-z0-9]/gi, "").toLowerCase()).filter((t) => t.length > 2);
  const hashtags = [...new Set(["techbydave", "worthitorawaste", ...words])].slice(0, 8).map((t) => "#" + t).join(" ");
  return [post.title, v ? `My verdict: ${v.word}. ${post.vline}`.trim() : post.vline, "Full verdict at techbydave.com (link in bio).", hashtags].filter(Boolean).join("\n\n");
}

// ---------- drawing slides ----------
const CSS = `
.cz-wrap{display:grid;gap:16px}
.cz-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
.cz-bar .in{flex:1 1 320px;min-width:0}
.cz-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:14px}
.cz-thumb{position:relative;border-radius:14px;overflow:hidden;background:#0a1124;aspect-ratio:4/5;cursor:pointer;border:0;padding:0;outline-offset:3px}
.cz-thumb[aria-pressed=true]{outline:3px solid var(--beacon)}
.cz-thumb .cz-scale{position:absolute;left:0;top:0;width:${W}px;height:${H}px;transform-origin:0 0;pointer-events:none}
.cz-thumb .cz-n{position:absolute;left:8px;bottom:8px;font:600 12px/1 var(--body);background:rgba(10,17,36,.8);color:#fff;padding:5px 8px;border-radius:99px}
.cz-edit{display:grid;gap:10px}
.cz-edit textarea{min-height:110px}
.cz-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.cz-cap{min-height:150px;font:14px/1.5 var(--body)}
.cz-stage{position:fixed;left:-99999px;top:0;width:${W}px;height:${H}px;pointer-events:none}
.cz{position:relative;width:${W}px;height:${H}px;overflow:hidden;font-family:"Plus Jakarta Sans",system-ui,sans-serif;color:#eceef2;background:#0a1124;box-sizing:border-box}
.cz *{box-sizing:border-box;margin:0;text-align:left}
.cz ul,.cz li{list-style:none!important;margin:0!important}
.cz.light{background:#eceef2;color:#0a1124}
.cz .glow{position:absolute;inset:0;background:radial-gradient(760px 520px at 85% 0%,rgba(42,58,104,.7),transparent 70%)}
.cz.light .glow{display:none}
.cz .top{position:absolute;left:80px;right:80px;top:64px;display:flex;justify-content:space-between;align-items:center;font:800 34px/1 "Plus Jakarta Sans",sans-serif;letter-spacing:-.03em}
.cz .top i{font-style:normal;color:#8a93a4}
.cz .top span{font:600 28px/1 "Plus Jakarta Sans",sans-serif;letter-spacing:0;color:#8a93a4}
.cz .foot{position:absolute;left:80px;right:80px;bottom:64px;display:flex;justify-content:space-between;align-items:center;font:600 28px/1 "Plus Jakarta Sans",sans-serif;color:#a8b0bd}
.cz.light .foot{color:#4a5266}
.cz .swipe{color:#eceef2}.cz.light .swipe{color:#0a1124}
.cz .box{position:absolute;left:80px;right:80px;top:170px;bottom:150px;display:flex;flex-direction:column;justify-content:center;gap:40px}
.cz h2{font:800 92px/1.02 "Plus Jakarta Sans",sans-serif;letter-spacing:-.045em;color:#f4f6f9}
.cz.light h2{color:#0a1124}
.cz .chip{align-self:flex-start;display:inline-flex;align-items:center;gap:16px;padding:16px 28px 16px 20px;border-radius:999px;font:800 36px/1 "Plus Jakarta Sans",sans-serif;letter-spacing:-.01em}
.cz .chip b{width:26px;height:26px;border-radius:50%;display:block}
.cz ul{list-style:none;padding:0;display:grid;gap:30px}
.cz li{position:relative;padding-left:46px;font:500 46px/1.3 Literata,Georgia,serif;color:#dfe2e8}
.cz.light li{color:#1c2337}
.cz li::before{content:"";position:absolute;left:0;top:.52em;width:20px;height:20px;border-radius:50%;background:#c6ccd6}
.cz.light li::before{background:#1c2a52}
.cz .lead{font:500 52px/1.32 Literata,Georgia,serif;color:#dfe2e8}
.cz.light .lead{color:#1c2337}
.cz .photo{position:absolute;left:60px;right:60px;top:150px;height:610px;border-radius:44px;overflow:hidden;background:#131d3b}
.cz .photo img{width:100%;height:100%;object-fit:cover;display:block}
.cz.cover .box{top:800px;bottom:140px;justify-content:flex-start;gap:28px}
.cz.cover.nophoto .box{top:170px;justify-content:center;gap:44px}
.cz.cover h2{font-size:76px}
.cz.cover.nophoto h2{font-size:104px}
.cz .big{font:800 220px/.9 "Plus Jakarta Sans",sans-serif;letter-spacing:-.06em}
.cz .label{font:700 34px/1 "Plus Jakarta Sans",sans-serif;color:#a8b0bd}
.cz.light .label{color:#4a5266}
.cz .url{font:800 96px/1 "Plus Jakarta Sans",sans-serif;letter-spacing:-.045em;color:#f4f6f9}
.cz .q{font:600 170px/.6 Literata,Georgia,serif;color:#2a3a68}
`;
let cssDone = false;
function addCss() { if (cssDone) return; cssDone = true; const s = document.createElement("style"); s.textContent = CSS; document.head.appendChild(s); }

function chip(v) {
  const d = VERDICT[v] ?? VERDICT.WAIT;
  return `<div class="chip" style="background:${d.color};color:${d.ink}"><b style="background:${d.ink};opacity:.85"></b>${esc(d.word)}</div>`;
}

export function slideHTML(s, i, total) {
  const top = `<div class="top"><div>Tech<i>By</i>Dave</div><span>${i + 1} / ${total}</span></div>`;
  const last = i === total - 1;
  const foot = `<div class="foot"><span>techbydave.com</span>${last ? "" : `<span class="swipe">Swipe &rarr;</span>`}</div>`;
  if (s.type === "cover") {
    const photo = s.photo && s.image;
    return `<div class="cz cover${photo ? "" : " nophoto"}"><div class="glow"></div>${top}
      ${photo ? `<div class="photo"><img crossorigin="anonymous" src="${esc(s.image)}" alt=""></div>` : ""}
      <div class="box">${s.verdict ? chip(s.verdict) : ""}<h2 data-fit="${photo ? 290 : 760}">${esc(s.title)}</h2></div>${foot}</div>`;
  }
  if (s.type === "point") {
    return `<div class="cz light"><div class="glow"></div>${top}<div class="box"><h2 data-fit="300" style="font-size:80px">${esc(s.title)}</h2>
      <ul data-fit="620">${(s.lines ?? []).filter(Boolean).map((l) => `<li>${esc(l)}</li>`).join("")}</ul></div>${foot}</div>`;
  }
  if (s.type === "verdict") {
    const d = VERDICT[s.verdict] ?? VERDICT.WAIT;
    return `<div class="cz"><div class="glow"></div>${top}<div class="box"><p class="label">My verdict</p><p class="big" style="color:${d.color}">${esc(d.word)}</p>
      ${s.text ? `<p class="lead" data-fit="520">${esc(s.text)}</p>` : ""}</div>${foot}</div>`;
  }
  if (s.type === "take") {
    return `<div class="cz"><div class="glow"></div>${top}<div class="box"><p class="q">&ldquo;</p><p class="label">${esc(s.title || "My take")}</p>
      <p class="lead" data-fit="680" style="font-style:italic">${esc(s.text)}</p></div>${foot}</div>`;
  }
  return `<div class="cz"><div class="glow"></div>${top}<div class="box" style="gap:34px"><p class="label">${esc(s.title || "Read the full verdict")}</p>
    <p class="url" data-fit="200">${esc(s.text || "techbydave.com")}</p><p class="lead" style="color:#a8b0bd">${esc(s.sub || "")}</p></div>${foot}</div>`;
}

// Shrinks text marked data-fit="maxHeight" until it fits. Works on full-size slides (transforms don't change layout sizes).
function fitAll(root) {
  root.querySelectorAll("[data-fit]").forEach((el) => {
    const max = +el.dataset.fit; let size = parseFloat(getComputedStyle(el).fontSize); let guard = 40;
    const kids = el.tagName === "UL" ? [...el.children] : [el];
    while (el.scrollHeight > max && size > 26 && guard--) { size *= 0.93; kids.forEach((k) => { k.style.fontSize = size + "px"; }); }
  });
}

// ---------- export helpers ----------
function loadScript(src, test) {
  if (test()) return Promise.resolve();
  return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Couldn't load the exporter. Check your connection and try again.")); document.head.appendChild(s); });
}
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
// A plain (stored, no compression) zip: JPEGs are already compressed.
export function zip(files) {
  const enc = new TextEncoder(), parts = [], central = []; let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = f.data, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(8, 0, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: "application/zip" });
}
function save(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
const slug = (s) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "carousel";

// ---------- the page ----------
export function createCarousel({ root, toast }) {
  addCss();
  const S = { posts: [], post: null, slides: [], sel: 0, caption: "", busy: false };

  root.innerHTML = `<div class="cz-wrap">
    <div class="panel"><div class="panel-head"><h2>Make a carousel from a post</h2></div>
      <form class="cz-bar" id="cz-form"><input class="in" id="cz-url" type="url" inputmode="url" placeholder="Paste a techbydave.com post link" aria-label="Post link">
        <select class="in" id="cz-pick" aria-label="Or pick a recent post" style="flex:1 1 240px;min-width:0"><option value="">Or pick a recent post</option></select>
        <button class="btn primary" type="submit" id="cz-go">Make carousel</button></form>
      <p class="muted small" style="margin:10px 0 0">Slides are 1080 x 1350, the 4:5 size Instagram, TikTok photo posts and LinkedIn all take. Click a slide to edit its text.</p></div>
    <div id="cz-body"></div></div><div class="cz-stage" id="cz-stage" aria-hidden="true"></div>`;
  const $ = (s) => root.querySelector(s);

  fetch(`${SITE}/search.json`, { cache: "no-store" }).then((r) => r.json()).then((list) => {
    S.posts = Array.isArray(list) ? list : [];
    $("#cz-pick").insertAdjacentHTML("beforeend", S.posts.slice(0, 40).map((p, i) => `<option value="${i}">${esc(p.t)}</option>`).join(""));
  }).catch(() => {});
  $("#cz-pick").onchange = () => { const p = S.posts[+$("#cz-pick").value]; if (p) { $("#cz-url").value = `${SITE}/${p.u}`; make(); } };
  $("#cz-form").onsubmit = (e) => { e.preventDefault(); make(); };

  async function make() {
    const url = postUrl($("#cz-url").value);
    if (!url) { toast("Paste a link to a post on techbydave.com, like techbydave.com/posts/….html", true); return; }
    const btn = $("#cz-go"); btn.disabled = true; btn.textContent = "Reading the post…";
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error(r.status === 404 ? "That post wasn't found on techbydave.com." : `techbydave.com answered ${r.status}.`);
      S.post = parsePost(await r.text(), url);
      if (!S.post.title) throw new Error("Couldn't read that post.");
      const meta = S.posts.find((p) => url.endsWith("/" + p.u));
      S.caption = captionFor(S.post, meta?.k ?? "");
      S.slides = slidesFor(S.post); S.sel = 0;
      draw();
    } catch (err) { toast(err.message || "Couldn't read that post.", true); }
    finally { btn.disabled = false; btn.textContent = "Make carousel"; }
  }

  function thumbs() {
    const grid = $("#cz-grid"); if (!grid) return;
    grid.innerHTML = S.slides.map((s, i) => `<button type="button" class="cz-thumb" data-i="${i}" aria-pressed="${i === S.sel}" aria-label="Slide ${i + 1}"><div class="cz-scale">${slideHTML(s, i, S.slides.length)}</div></button>`).join("");
    const scaleAll = () => grid.querySelectorAll(".cz-thumb").forEach((t) => { t.querySelector(".cz-scale").style.transform = `scale(${t.clientWidth / W})`; });
    scaleAll(); fitAll(grid);
    new ResizeObserver(scaleAll).observe(grid);
    grid.onclick = (e) => { const b = e.target.closest(".cz-thumb"); if (!b) return; S.sel = +b.dataset.i; thumbs(); editor(); };
  }

  function editor() {
    const box = $("#cz-edit"); if (!box) return;
    const s = S.slides[S.sel]; if (!s) { box.innerHTML = ""; return; }
    const kind = { cover: "Cover", point: "Point", verdict: "Verdict", take: "My take", cta: "Last slide" }[s.type];
    let fields = "";
    if (s.type === "cover") fields = `<label class="field"><span>Headline</span><textarea class="in" data-k="title">${esc(s.title)}</textarea></label>
      ${s.image ? `<label class="cz-row"><input type="checkbox" data-k="photo" ${s.photo ? "checked" : ""}> Show the post's photo</label>` : ""}`;
    if (s.type === "point") fields = `<label class="field"><span>Heading</span><input class="in" data-k="title" value="${esc(s.title)}"></label>
      <label class="field"><span>Points, one per line</span><textarea class="in" data-k="lines">${esc((s.lines ?? []).join("\n"))}</textarea></label>`;
    if (s.type === "verdict") fields = `<label class="field"><span>Verdict</span><select class="in" data-k="verdict">${Object.entries(VERDICT).map(([k, v]) => `<option value="${k}" ${k === s.verdict ? "selected" : ""}>${v.word}</option>`).join("")}</select></label>
      <label class="field"><span>Line under it</span><textarea class="in" data-k="text">${esc(s.text)}</textarea></label>`;
    if (s.type === "take") fields = `<label class="field"><span>Your take</span><textarea class="in" data-k="text">${esc(s.text)}</textarea></label>`;
    if (s.type === "cta") fields = `<label class="field"><span>Small heading</span><input class="in" data-k="title" value="${esc(s.title)}"></label>
      <label class="field"><span>Big text</span><input class="in" data-k="text" value="${esc(s.text)}"></label>
      <label class="field"><span>Line under it</span><input class="in" data-k="sub" value="${esc(s.sub)}"></label>`;
    box.innerHTML = `<div class="panel-head"><h2>Slide ${S.sel + 1}: ${kind}</h2></div>${fields}
      <div class="cz-row"><button class="btn ghost sm" type="button" data-act="up" ${S.sel === 0 ? "disabled" : ""}>Move left</button>
      <button class="btn ghost sm" type="button" data-act="down" ${S.sel === S.slides.length - 1 ? "disabled" : ""}>Move right</button>
      <button class="btn ghost sm" type="button" data-act="add">Add a point slide after</button>
      <button class="btn ghost sm" type="button" data-act="del" ${S.slides.length < 2 ? "disabled" : ""}>Remove slide</button></div>`;
    box.oninput = box.onchange = (e) => {
      const k = e.target.dataset.k; if (!k) return;
      s[k] = k === "photo" ? e.target.checked : k === "lines" ? e.target.value.split("\n").map(clean).filter(Boolean) : e.target.value;
      clearTimeout(box._t); box._t = setTimeout(thumbs, 120);
    };
    box.onclick = (e) => {
      const a = e.target.closest("[data-act]")?.dataset.act; if (!a) return;
      const i = S.sel, L = S.slides;
      if (a === "up" && i > 0) { [L[i - 1], L[i]] = [L[i], L[i - 1]]; S.sel--; }
      if (a === "down" && i < L.length - 1) { [L[i + 1], L[i]] = [L[i], L[i + 1]]; S.sel++; }
      if (a === "add") { L.splice(i + 1, 0, { type: "point", title: "New point", lines: ["Write the first point here"] }); S.sel = i + 1; }
      if (a === "del" && L.length > 1) { L.splice(i, 1); S.sel = Math.max(0, i - 1); }
      thumbs(); editor();
    };
  }

  function draw() {
    $("#cz-body").innerHTML = `<div class="grid-2" style="display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:16px;align-items:start">
      <div class="panel"><div class="panel-head"><h2>${esc(S.post.title)}</h2><span class="muted small">${S.slides.length} slides</span></div><div class="cz-grid" id="cz-grid"></div></div>
      <div style="display:grid;gap:16px"><div class="panel cz-edit" id="cz-edit"></div>
        <div class="panel"><div class="panel-head"><h2>Download</h2></div>
          <div class="cz-row"><button class="btn primary" type="button" id="cz-png">Images (.zip)</button><button class="btn ghost" type="button" id="cz-pdf">PDF for LinkedIn</button></div>
          <p class="muted small" style="margin:10px 0 0">Instagram and TikTok take the images. LinkedIn shows a PDF as a swipeable document.</p></div>
        <div class="panel"><div class="panel-head"><h2>Caption</h2><button class="btn ghost sm" type="button" id="cz-copy">Copy</button></div>
          <textarea class="in cz-cap" id="cz-cap" aria-label="Caption">${esc(S.caption)}</textarea></div></div></div>`;
    if (window.matchMedia("(max-width: 900px)").matches) $("#cz-body > div").style.gridTemplateColumns = "minmax(0,1fr)";
    $("#cz-cap").oninput = (e) => { S.caption = e.target.value; };
    $("#cz-copy").onclick = async () => { try { await navigator.clipboard.writeText(S.caption); toast("Caption copied."); } catch { toast("Couldn't copy. Select the text and copy it.", true); } };
    $("#cz-png").onclick = () => run($("#cz-png"), async (imgs) => save(zip(imgs.map((b, i) => ({ name: `${slug(S.post.title)}-${String(i + 1).padStart(2, "0")}.jpg`, data: b.bytes }))), `${slug(S.post.title)}-carousel.zip`));
    $("#cz-pdf").onclick = () => run($("#cz-pdf"), async (imgs) => {
      await loadScript("https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js", () => !!window.jspdf);
      const pdf = new window.jspdf.jsPDF({ orientation: "portrait", unit: "px", format: [W, H], hotfixes: ["px_scaling"] });
      imgs.forEach((b, i) => { if (i) pdf.addPage([W, H], "portrait"); pdf.addImage(b.url, "JPEG", 0, 0, W, H); });
      save(pdf.output("blob"), `${slug(S.post.title)}-carousel.pdf`);
    });
    thumbs(); editor();
  }

  async function render() {
    await loadScript("https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js", () => !!window.html2canvas);
    await document.fonts?.ready;
    const stage = $("#cz-stage"), out = [];
    for (let i = 0; i < S.slides.length; i++) {
      stage.innerHTML = slideHTML(S.slides[i], i, S.slides.length);
      await Promise.all([...stage.querySelectorAll("img")].map((im) => im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; })));
      fitAll(stage);
      const c = await window.html2canvas(stage.firstElementChild, { width: W, height: H, scale: 1, useCORS: true, backgroundColor: null, logging: false });
      const url = c.toDataURL("image/jpeg", 0.92);
      const bytes = Uint8Array.from(atob(url.split(",")[1]), (ch) => ch.charCodeAt(0));
      out.push({ url, bytes });
    }
    stage.innerHTML = "";
    return out;
  }
  async function run(btn, after) {
    if (S.busy) return; S.busy = true; const label = btn.textContent; btn.disabled = true; btn.textContent = "Drawing slides…";
    try { await after(await render()); toast("Carousel downloaded."); }
    catch (err) { toast(err.message || "Couldn't make the files.", true); }
    finally { S.busy = false; btn.disabled = false; btn.textContent = label; }
  }

  return { reset() {} };
}
