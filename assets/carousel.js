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
  // data-photo is the plain photo behind the site's branded cover; the og:image card has text on it, so skip that.
  const og = doc.querySelector('meta[property="og:image"]')?.getAttribute("content") || "";
  const image = abs(heroImg?.getAttribute("data-photo") || heroImg?.getAttribute("src") || (/\/_c\/[^/]*-share\.jpg$/.test(og) ? "" : og));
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
.cz-wrap label.cz-row{display:inline-flex;flex-wrap:nowrap;gap:8px;grid-template-columns:none}
.cz-wrap .cz-row input[type=radio],.cz-wrap .cz-row input[type=checkbox]{width:auto;height:auto;margin:0;flex:none}
.cz-chip{min-width:40px;height:36px;border-radius:10px;border:1px solid var(--line,#d4d8e0);background:transparent;color:inherit;font:600 14px/1 var(--body);cursor:pointer}
.cz-chip[aria-pressed="true"]{background:var(--beacon,#38bdf8);border-color:var(--beacon,#38bdf8);color:var(--on-beacon,#0a1124)}
.cz-res{list-style:none;margin:12px 0 0;padding:0;display:grid;gap:8px}
.cz-st{font-size:12px;font-weight:700;padding:3px 8px;border-radius:999px;background:rgba(127,127,127,.15)}
.cz-st-published,.cz-st-scheduled{background:rgba(47,191,113,.18);color:#1f8a52}.cz-st-failed{background:rgba(239,90,90,.16);color:#c43d3d}
.cz-stage{position:fixed;left:-99999px;top:0;width:${W}px;height:${H}px;pointer-events:none}
.cz{position:relative;width:${W}px;height:${H}px;overflow:hidden;font-family:"Plus Jakarta Sans",system-ui,sans-serif;color:#eceef2;background:#0a1124;box-sizing:border-box}
.cz *{box-sizing:border-box;margin:0;text-align:left}
.cz .pic{width:100%;height:100%;background-size:cover;background-position:center;background-repeat:no-repeat}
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
const CSS2 = `
.cz .hl{color:#5cc8ff}
/* ---- Spotlight: dark, centred, photo card with a glow (like the Bose cover) ---- */
.cz.t-spot{background:radial-gradient(1000px 560px at 50% -6%,#123067 0%,transparent 70%),#050913;color:#eceef2}
.t-spot .card{position:absolute;left:88px;right:88px;top:120px;height:600px;border-radius:40px;overflow:hidden;background:linear-gradient(160deg,#f3f5f8,#c9d0dc)}

.t-spot .card .tag{position:absolute;left:28px;top:26px;padding:14px 22px;border-radius:999px;background:#0e1630;color:#fff;font:800 25px/1 "Plus Jakarta Sans",sans-serif;letter-spacing:.14em}
.t-spot .card .tag em{font-style:normal;color:#ffbf3d}
.t-spot .beam{position:absolute;left:140px;right:140px;top:680px;height:170px;background:radial-gradient(ellipse at 50% 35%,rgba(40,170,255,.55) 0%,rgba(40,170,255,.18) 38%,rgba(40,170,255,0) 70%)}
.t-spot .mid{position:absolute;left:70px;right:70px;top:830px;bottom:235px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px;text-align:center}
.t-spot .mid *{text-align:center}
.t-spot .pill{padding:14px 26px;border-radius:999px;border:2px solid rgba(92,200,255,.55);color:#8fd8ff;font:800 27px/1 "Plus Jakarta Sans",sans-serif;letter-spacing:.16em;background:rgba(92,200,255,.06)}
.t-spot h2{font:800 84px/1.04 "Plus Jakarta Sans",sans-serif;letter-spacing:-.045em;color:#f4f6f9}
.t-spot .brand{position:absolute;left:0;right:0;bottom:70px;display:flex;flex-direction:column;align-items:center;gap:22px}
.t-spot .brand .row{display:flex;align-items:center;gap:26px;font:800 42px/1 "Plus Jakarta Sans",sans-serif;letter-spacing:-.03em;color:#fff}
.t-spot .brand .row::before,.t-spot .brand .row::after{content:"";width:150px;height:2px;background:rgba(255,255,255,.28)}
.t-spot .brand .row b{width:16px;height:16px;border-radius:50%;background:#ffbf3d}
.t-spot .brand .url{font:700 32px/1 "Plus Jakarta Sans",sans-serif;color:#5cc8ff}
.t-spot .full{position:absolute;left:80px;right:80px;top:130px;bottom:230px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:40px;text-align:center}
.t-spot .full *{text-align:center}
.t-spot .tiles{display:grid;gap:22px;width:100%}
.t-spot .tile{padding:30px 34px;border-radius:30px;background:rgba(255,255,255,.05);border:2px solid rgba(255,255,255,.09);font:600 44px/1.3 "Plus Jakarta Sans",sans-serif;color:#dfe2e8;text-align:left!important}
.t-spot .num{font:600 26px/1 "Plus Jakarta Sans",sans-serif;color:#8a93a4;position:absolute;right:80px;top:70px;white-space:nowrap}
.t-spot .big{font:800 220px/.9 "Plus Jakarta Sans",sans-serif;letter-spacing:-.06em}
.t-spot .glowv{position:absolute;left:60px;right:60px;top:420px;height:520px}
.t-spot .lead{font:600 46px/1.3 "Plus Jakarta Sans",sans-serif;color:#dfe2e8}
/* ---- Magazine: white, editorial serif headlines ---- */
.cz.t-mag{background:#ffffff;color:#0a1124}
.t-mag .ph{position:absolute;left:0;right:0;top:0;height:760px;overflow:hidden;background:#e6e9ef}

.t-mag .mbox{position:absolute;left:84px;right:84px;top:820px;bottom:150px;display:flex;flex-direction:column;gap:26px}
.t-mag .kick{font:800 30px/1 "Plus Jakarta Sans",sans-serif;letter-spacing:-.01em}
.t-mag h2{font:600 80px/1.06 Literata,Georgia,serif;letter-spacing:-.025em;color:#0a1124}
.t-mag .rule{height:3px;background:#0a1124;width:120px}
.t-mag .mtop{position:absolute;left:84px;right:84px;top:70px;display:flex;justify-content:space-between;font:800 32px/1 "Plus Jakarta Sans",sans-serif;letter-spacing:-.03em}
.t-mag .mtop span{font:600 26px/1 "Plus Jakarta Sans",sans-serif;color:#8a93a4;letter-spacing:0}
.t-mag .mfoot{position:absolute;left:84px;right:84px;bottom:66px;display:flex;justify-content:space-between;font:600 27px/1 "Plus Jakarta Sans",sans-serif;color:#4a5266;border-top:2px solid #e6e9ef;padding-top:26px}
.t-mag .mbody{position:absolute;left:84px;right:84px;top:200px;bottom:170px;display:flex;flex-direction:column;justify-content:center;gap:40px}
.t-mag .items{display:grid}
.t-mag .item{padding:30px 0;border-top:2px solid #e6e9ef;font:400 44px/1.32 Literata,Georgia,serif;color:#1c2337}
.t-mag .item:last-child{border-bottom:2px solid #e6e9ef}
.t-mag .vword{font:600 230px/.9 Literata,Georgia,serif;letter-spacing:-.04em}
.t-mag .lead{font:400 50px/1.32 Literata,Georgia,serif;color:#1c2337}
/* ---- Bold: full-bleed photo, verdict colour blocks ---- */
.cz.t-bold{background:#0a1124;color:#fff}
.t-bold .bg{position:absolute;inset:0}

.t-bold .shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(5,9,19,.15) 0%,rgba(5,9,19,.25) 40%,rgba(5,9,19,.92) 72%,#050913 100%)}
.t-bold .bbox{position:absolute;left:76px;right:76px;bottom:150px;display:flex;flex-direction:column;gap:30px}
.t-bold h2{font:800 100px/.98 "Plus Jakarta Sans",sans-serif;letter-spacing:-.05em;color:#fff}
.t-bold .btop{position:absolute;left:76px;right:76px;top:66px;display:flex;justify-content:space-between;align-items:center;font:800 34px/1 "Plus Jakarta Sans",sans-serif;letter-spacing:-.03em;color:#fff}
.t-bold .btop span{font:700 26px/1 "Plus Jakarta Sans",sans-serif;padding:12px 18px;border-radius:999px;background:rgba(255,255,255,.14);letter-spacing:0}
.t-bold .bfoot{position:absolute;left:76px;right:76px;bottom:62px;display:flex;justify-content:space-between;font:700 27px/1 "Plus Jakarta Sans",sans-serif;color:rgba(255,255,255,.75)}
.t-bold .bmid{position:absolute;left:76px;right:76px;top:170px;bottom:150px;display:flex;flex-direction:column;justify-content:center;gap:44px}
.t-bold .bar{border-left:14px solid;padding:8px 0 8px 34px;font:700 44px/1.28 "Plus Jakarta Sans",sans-serif;color:#eceef2}
.t-bold .giant{font:800 128px/.95 "Plus Jakarta Sans",sans-serif;letter-spacing:-.055em}
.cz.t-bold.vblock .bfoot,.cz.t-bold.vblock .btop{color:inherit}
`;
let cssDone = false;
function addCss() { if (cssDone) return; cssDone = true; const s = document.createElement("style"); s.textContent = CSS + CSS2; document.head.appendChild(s); }

function chip(v) {
  const d = VERDICT[v] ?? VERDICT.WAIT;
  return `<div class="chip" style="background:${d.color};color:${d.ink}"><b style="background:${d.ink};opacity:.85"></b>${esc(d.word)}</div>`;
}

function studio(s, i, total) {
  const top = `<div class="top"><div>Tech<i>By</i>Dave</div><span>${i + 1} / ${total}</span></div>`;
  const last = i === total - 1;
  const foot = `<div class="foot"><span>techbydave.com</span>${last ? "" : `<span class="swipe">Swipe &rarr;</span>`}</div>`;
  if (s.type === "cover") {
    const photo = s.photo && s.image;
    return `<div class="cz cover${photo ? "" : " nophoto"}"><div class="glow"></div>${top}
      ${photo ? `<div class="photo">${pic(s.image)}</div>` : ""}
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


// Highlights prices like $199, CA$1,299 or $39.90 in a headline.
const hl = (t) => esc(t).replace(/((?:CA|US|C)?\$\s?\d[\d,]*(?:\.\d+)?)/g, '<span class="hl">$1</span>');
const vd = (v) => VERDICT[v] ?? VERDICT.WAIT;
const pic = (url) => `<div class="pic" style="background-image:url('${esc(String(url).replace(/['()\\]/g, (c) => encodeURIComponent(c)))}')"></div>`;
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };

function spotlight(s, i, total) {
  const last = i === total - 1;
  const brand = `<div class="brand"><div class="row"><b></b>TechByDave</div><div class="url">${last ? "Link in bio" : "techbydave.com"}</div></div>`;
  const num = `<span class="num">${i + 1} / ${total}</span>`;
  if (s.type === "cover") {
    const photo = s.photo && s.image;
    return `<div class="cz t-spot">${photo ? `<div class="card">${pic(s.image)}<span class="tag">WORTH IT <em>OR</em> A WASTE?</span></div><div class="beam"></div>` : ""}
      <div class="mid" style="${photo ? "" : "top:200px"}"><span class="pill">${s.verdict ? "MY VERDICT: " + esc(vd(s.verdict).word.toUpperCase()) : "HONEST REVIEW"}</span><h2 data-fit="${photo ? 250 : 600}" style="${photo ? "" : "font-size:110px"}">${hl(s.title)}</h2></div>${brand}</div>`;
  }
  if (s.type === "point") {
    return `<div class="cz t-spot">${num}<div class="full"><h2 data-fit="230" style="font-size:72px">${hl(s.title)}</h2>
      <div class="tiles" data-fit="700">${(s.lines ?? []).filter(Boolean).map((l) => `<div class="tile">${hl(l)}</div>`).join("")}</div></div>${brand}</div>`;
  }
  if (s.type === "verdict") {
    const d = vd(s.verdict);
    return `<div class="cz t-spot">${num}<div class="glowv" style="background:radial-gradient(ellipse at 50% 50%,${rgba(d.color, .32)} 0%,${rgba(d.color, 0)} 65%)"></div><div class="full"><span class="pill">MY VERDICT</span><p class="big" style="color:${d.color}">${esc(d.word)}</p>
      ${s.text ? `<p class="lead" data-fit="380">${hl(s.text)}</p>` : ""}</div>${brand}</div>`;
  }
  if (s.type === "take") {
    return `<div class="cz t-spot">${num}<div class="full"><span class="pill">${esc((s.title || "My take").toUpperCase())}</span><p class="lead" data-fit="640" style="font-style:italic">&ldquo;${esc(s.text)}&rdquo;</p></div>${brand}</div>`;
  }
  return `<div class="cz t-spot">${num}<div class="full"><span class="pill">${esc((s.title || "Read the full verdict").toUpperCase())}</span><h2 style="font-size:104px;color:#5cc8ff">${esc(s.text || "techbydave.com")}</h2><p class="lead" style="color:#a8b0bd">${esc(s.sub || "")}</p></div>${brand}</div>`;
}

function magazine(s, i, total) {
  const last = i === total - 1;
  const top = `<div class="mtop"><div>Tech<span style="color:#8a93a4;font:inherit">By</span>Dave</div><span>${i + 1} / ${total}</span></div>`;
  const foot = `<div class="mfoot"><span>techbydave.com</span><span style="color:#0a1124">${last ? "Link in bio" : "Swipe &rarr;"}</span></div>`;
  if (s.type === "cover") {
    const photo = s.photo && s.image, d = vd(s.verdict);
    return `<div class="cz t-mag">${photo ? `<div class="ph">${pic(s.image)}</div>` : top}
      <div class="mbox" style="${photo ? "" : "top:220px;justify-content:center"}">${s.verdict ? `<span class="kick" style="color:${d.color === "#c6ccd6" ? "#4a5266" : d.color}">Verdict: ${esc(d.word)}</span>` : ""}<h2 data-fit="${photo ? 320 : 760}" style="${photo ? "" : "font-size:104px"}">${esc(s.title)}</h2><div class="rule"></div></div>${foot}</div>`;
  }
  if (s.type === "point") {
    return `<div class="cz t-mag">${top}<div class="mbody"><h2 data-fit="260">${esc(s.title)}</h2><div class="items" data-fit="700">${(s.lines ?? []).filter(Boolean).map((l) => `<div class="item">${esc(l)}</div>`).join("")}</div></div>${foot}</div>`;
  }
  if (s.type === "verdict") {
    const d = vd(s.verdict);
    return `<div class="cz t-mag">${top}<div class="mbody"><span class="kick" style="color:#4a5266">My verdict</span><p class="vword" style="color:${d.color === "#c6ccd6" ? "#2a3a68" : d.color}">${esc(d.word)}</p><div class="rule"></div>
      ${s.text ? `<p class="lead" data-fit="420">${esc(s.text)}</p>` : ""}</div>${foot}</div>`;
  }
  if (s.type === "take") {
    return `<div class="cz t-mag">${top}<div class="mbody"><span class="kick" style="color:#4a5266">${esc(s.title || "My take")}</span><p class="lead" data-fit="760" style="font-style:italic;font-size:56px">&ldquo;${esc(s.text)}&rdquo;</p></div>${foot}</div>`;
  }
  return `<div class="cz t-mag">${top}<div class="mbody"><span class="kick" style="color:#4a5266">${esc(s.title || "Read the full verdict")}</span><h2 style="font-size:110px">${esc(s.text || "techbydave.com")}</h2><div class="rule"></div><p class="lead">${esc(s.sub || "")}</p></div>${foot}</div>`;
}

function bold(s, i, total) {
  const last = i === total - 1;
  const top = `<div class="btop"><div>TechByDave</div><span>${i + 1} / ${total}</span></div>`;
  const foot = `<div class="bfoot"><span>techbydave.com</span><span>${last ? "Link in bio" : "Swipe &rarr;"}</span></div>`;
  const d = vd(s.verdict);
  if (s.type === "cover") {
    const photo = s.photo && s.image;
    return `<div class="cz t-bold">${photo ? `<div class="bg">${pic(s.image)}</div><div class="shade"></div>` : ""}${top}
      <div class="bbox">${s.verdict ? chip(s.verdict) : ""}<h2 data-fit="${photo ? 520 : 900}">${hl(s.title)}</h2></div>${foot}</div>`;
  }
  if (s.type === "point") {
    const accent = ["#5cc8ff", "#2fbf71", "#ffbf3d", "#c6ccd6"][i % 4];
    return `<div class="cz t-bold">${top}<div class="bmid"><p class="giant" data-fit="300" style="color:${accent}">${esc(s.title)}</p>
      <div style="display:grid;gap:34px" data-fit="640">${(s.lines ?? []).filter(Boolean).map((l) => `<div class="bar" style="border-color:${accent}">${hl(l)}</div>`).join("")}</div></div>${foot}</div>`;
  }
  if (s.type === "verdict") {
    return `<div class="cz t-bold vblock" style="background:${d.color};color:${d.ink}">${top}<div class="bmid"><p style="font:800 40px/1 'Plus Jakarta Sans',sans-serif">My verdict</p><p class="giant" style="font-size:250px">${esc(d.word)}</p>
      ${s.text ? `<p data-fit="420" style="font:700 50px/1.25 'Plus Jakarta Sans',sans-serif">${esc(s.text)}</p>` : ""}</div>${foot}</div>`;
  }
  if (s.type === "take") {
    return `<div class="cz t-bold">${top}<div class="bmid"><p class="giant" style="color:#5cc8ff;font-size:110px">${esc(s.title || "My take")}</p><p data-fit="700" style="font:600 52px/1.3 'Plus Jakarta Sans',sans-serif;color:#eceef2">${esc(s.text)}</p></div>${foot}</div>`;
  }
  return `<div class="cz t-bold vblock" style="background:#eceef2;color:#0a1124">${top}<div class="bmid"><p style="font:800 40px/1 'Plus Jakarta Sans',sans-serif">${esc(s.title || "Read the full verdict")}</p><p class="giant">${esc(s.text || "techbydave.com")}</p><p style="font:600 44px/1.3 'Plus Jakarta Sans',sans-serif;color:#4a5266">${esc(s.sub || "")}</p></div>${foot}</div>`;
}

export const TEMPLATES = [
  { id: "spotlight", name: "Spotlight", note: "Dark, centred, photo card with a glow", render: spotlight },
  { id: "studio", name: "Studio", note: "Navy covers, light point slides", render: studio },
  { id: "magazine", name: "Magazine", note: "White, serif headlines, full-width photo", render: magazine },
  { id: "bold", name: "Bold", note: "Full-bleed photo, big colour blocks", render: bold },
];
export function slideHTML(s, i, total, tpl = "spotlight") {
  return (TEMPLATES.find((t) => t.id === tpl) ?? TEMPLATES[0]).render(s, i, total);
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

// ---- posting helpers ----------------------------------------------------------------------------
const X_MAX = 4;
const IG_MAX = 10; // Instagram's API takes up to 10 photos in a carousel
const STATUS = { pending: "Sending…", publishing: "Posting…", processing: "Posting…", published: "Posted", scheduled: "Scheduled", partial: "Partly posted", failed: "Failed" };
// X gets four photos: the cover, the first point, the verdict and the last slide.
export function defaultXPick(slides) {
  const pick = [0];
  const add = (i) => { if (i >= 0 && !pick.includes(i) && pick.length < X_MAX) pick.push(i); };
  add(slides.findIndex((s) => s.type === "point"));
  add(slides.findIndex((s) => s.type === "verdict"));
  add(slides.length - 1);
  for (let i = 1; pick.length < Math.min(X_MAX, slides.length); i++) add(i);
  return pick.sort((a, b) => a - b);
}
// Short X text for the carousel; Buffer posts it to X for free.
export function xCaptionFor(post) {
  const v = VERDICT[post.verdict];
  const lines = [post.title, v ? `My verdict: ${v.word}.${post.vline ? " " + post.vline : ""}` : post.vline, "Full verdict: techbydave.com", "#techbydave"];
  let out = lines.filter(Boolean).join("\n\n");
  if ([...out].length > 280 && v) out = [post.title, `My verdict: ${v.word}.`, "Full verdict: techbydave.com", "#techbydave"].join("\n\n");
  return [...out].slice(0, 280).join("");
}
const defaultTime = () => { const d = new Date(Date.now() + 60 * 60_000); d.setMinutes(0, 0, 0); return new Date(+d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

export function createCarousel({ root, toast, demo = false, api = null, bufferApi = null, supabaseUrl = "", anonKey = "", getToken = null }) {
  addCss();
  let saved = "spotlight"; try { saved = localStorage.getItem("tbd-carousel-tpl") || saved; } catch { /* private mode */ }
  const S = { posts: [], post: null, slides: [], sel: 0, caption: "", xCaption: "", xPick: [], to: { instagram: true, twitter: true }, when: "", accounts: null, acctNote: "", results: [], busy: false, tpl: TEMPLATES.some((t) => t.id === saved) ? saved : "spotlight" };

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
      S.slides = slidesFor(S.post); S.sel = 0; S.results = [];
      S.xCaption = xCaptionFor(S.post); S.xPick = defaultXPick(S.slides);
      draw();
    } catch (err) { toast(err.message || "Couldn't read that post.", true); }
    finally { btn.disabled = false; btn.textContent = "Make carousel"; }
  }

  function thumbs() {
    const grid = $("#cz-grid"); if (!grid) return;
    grid.innerHTML = S.slides.map((s, i) => `<button type="button" class="cz-thumb" data-i="${i}" aria-pressed="${i === S.sel}" aria-label="Slide ${i + 1}"><div class="cz-scale">${slideHTML(s, i, S.slides.length, S.tpl)}</div></button>`).join("");
    const scaleAll = () => grid.querySelectorAll(".cz-thumb").forEach((t) => { t.querySelector(".cz-scale").style.transform = `scale(${t.clientWidth / W})`; });
    scaleAll(); fitAll(grid);
    new ResizeObserver(scaleAll).observe(grid);
    grid.onclick = (e) => { const b = e.target.closest(".cz-thumb"); if (!b) return; S.sel = +b.dataset.i; thumbs(); editor(); };
    S.xPick = S.xPick.filter((i) => i < S.slides.length); if (!S.xPick.length) S.xPick = defaultXPick(S.slides);
    if ($("#cz-post") && !S.busy) xPicker();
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
      <div class="panel"><div class="panel-head"><h2>${esc(S.post.title)}</h2><span class="muted small">${S.slides.length} slides</span></div>
        <div class="seg cz-tpls" role="radiogroup" aria-label="Template" style="margin-bottom:14px;flex-wrap:wrap">${TEMPLATES.map((t) => `<button type="button" role="radio" aria-checked="${t.id === S.tpl}" data-tpl="${t.id}" title="${esc(t.note)}">${esc(t.name)}</button>`).join("")}</div>
        <div class="cz-grid" id="cz-grid"></div></div>
      <div style="display:grid;gap:16px"><div class="panel cz-edit" id="cz-edit"></div>
        <div class="panel"><div class="panel-head"><h2>Download</h2></div>
          <div class="cz-row"><button class="btn primary" type="button" id="cz-png">Images (.zip)</button><button class="btn ghost" type="button" id="cz-pdf">PDF for LinkedIn</button></div>
          <p class="muted small" style="margin:10px 0 0">Instagram and TikTok take the images. LinkedIn shows a PDF as a swipeable document.</p></div>
        <div class="panel"><div class="panel-head"><h2>Caption</h2><button class="btn ghost sm" type="button" id="cz-copy">Copy</button></div>
          <textarea class="in cz-cap" id="cz-cap" aria-label="Caption">${esc(S.caption)}</textarea></div>
        <div class="panel" id="cz-post"></div></div></div>`;
    if (window.matchMedia("(max-width: 900px)").matches) $("#cz-body > div").style.gridTemplateColumns = "minmax(0,1fr)";
    $("#cz-body .cz-tpls").onclick = (e) => { const b = e.target.closest("[data-tpl]"); if (!b) return; S.tpl = b.dataset.tpl; try { localStorage.setItem("tbd-carousel-tpl", S.tpl); } catch { /* private mode */ } $("#cz-body .cz-tpls").querySelectorAll("[data-tpl]").forEach((x) => x.setAttribute("aria-checked", String(x.dataset.tpl === S.tpl))); thumbs(); };
    $("#cz-cap").oninput = (e) => { S.caption = e.target.value; };
    $("#cz-copy").onclick = async () => { try { await navigator.clipboard.writeText(S.caption); toast("Caption copied."); } catch { toast("Couldn't copy. Select the text and copy it.", true); } };
    $("#cz-png").onclick = () => run($("#cz-png"), async (imgs) => save(zip(imgs.map((b, i) => ({ name: `${slug(S.post.title)}-${String(i + 1).padStart(2, "0")}.jpg`, data: b.bytes }))), `${slug(S.post.title)}-carousel.zip`));
    $("#cz-pdf").onclick = () => run($("#cz-pdf"), async (imgs) => {
      await loadScript("https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js", () => !!window.jspdf);
      const pdf = new window.jspdf.jsPDF({ orientation: "portrait", unit: "px", format: [W, H], hotfixes: ["px_scaling"] });
      imgs.forEach((b, i) => { if (i) pdf.addPage([W, H], "portrait"); pdf.addImage(b.url, "JPEG", 0, 0, W, H); });
      save(pdf.output("blob"), `${slug(S.post.title)}-carousel.pdf`);
    });
    thumbs(); editor(); postPanel();
  }

  async function render() {
    await loadScript("https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js", () => !!window.html2canvas);
    await document.fonts?.ready;
    const stage = $("#cz-stage"), out = [];
    for (let i = 0; i < S.slides.length; i++) {
      stage.innerHTML = slideHTML(S.slides[i], i, S.slides.length, S.tpl);
      await Promise.all([...stage.querySelectorAll(".pic")].map((el) => new Promise((r) => { const m = /url\(['"]?(.*?)['"]?\)/.exec(el.style.backgroundImage); if (!m) return r(); const im = new Image(); im.crossOrigin = "anonymous"; im.onload = im.onerror = r; im.src = m[1]; })));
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

  // ---- posting to Instagram and X through Zernio (the social-post Edge Function) ----------------
  async function loadAccounts() {
    if (S.accounts) return;
    if (demo) { S.accounts = [{ id: "demo-ig", platform: "instagram", username: "techby_dave" }, { id: "demo-x", platform: "twitter", username: "Techby_dave" }]; return; }
    if (!api) { S.accounts = []; S.acctNote = "Posting isn't hooked up on this page."; return; }
    const notes = [];
    const [igRes, xRes] = await Promise.allSettled([api("accounts"), bufferApi ? bufferApi("accounts") : Promise.resolve({ accounts: [] })]);
    S.accounts = [];
    if (igRes.status === "fulfilled") {
      const all = igRes.value.accounts ?? [];
      const igs = all.filter((a) => a.platform === "instagram" && !a.manual);
      const pick = igs.find((a) => !a.direct) ?? igs[0];
      if (pick) S.accounts.push(pick);
      else notes.push(...(igRes.value.warnings ?? []), ...(igRes.value.warnings?.length ? [] : ["Instagram isn't connected yet."]));
    } else notes.push(igRes.reason?.message || "Couldn't load Instagram.");
    if (xRes.status === "fulfilled") {
      S.accounts.push(...(xRes.value.accounts ?? []).map((a) => ({ ...a, via: "buffer" })));
      if (xRes.value.warning) notes.push(xRes.value.warning);
    } else notes.push(xRes.reason?.message || "Couldn't load X from Buffer.");
    S.acctNote = notes.join(" ");
  }

  function xPicker() {
    const box = $("#cz-xpick"); if (!box) return;
    box.innerHTML = S.slides.map((_, i) => `<button type="button" class="cz-chip" data-x="${i}" aria-pressed="${S.xPick.includes(i)}">${i + 1}</button>`).join("");
    box.onclick = (e) => {
      const b = e.target.closest("[data-x]"); if (!b) return; const i = +b.dataset.x;
      if (S.xPick.includes(i)) { if (S.xPick.length > 1) S.xPick = S.xPick.filter((x) => x !== i); }
      else if (S.xPick.length < X_MAX) S.xPick = [...S.xPick, i].sort((a, b) => a - b);
      else { toast(`X shows up to ${X_MAX} photos. Untick one first.`, true); return; }
      xPicker();
    };
  }

  async function postPanel() {
    const box = $("#cz-post"); if (!box) return;
    box.innerHTML = `<div class="panel-head"><h2>Post</h2></div><p class="muted small" style="margin:0">Loading your accounts…</p>`;
    await loadAccounts();
    if (!$("#cz-post")) return;
    const acct = (p) => S.accounts.find((a) => a.platform === p);
    const ig = acct("instagram"), x = acct("twitter");
    const min = new Date(Date.now() + 5 * 60_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    box.innerHTML = `<div class="panel-head"><h2>Post</h2><span class="muted small">X via Buffer</span></div>
      ${S.acctNote ? `<p class="muted small" style="margin:0 0 10px">${esc(S.acctNote)}</p>` : ""}
      <label class="cz-row"><input type="checkbox" data-to="instagram" ${ig ? "" : "disabled"} ${ig && S.to.instagram ? "checked" : ""}> <b>Instagram</b>${ig ? ` <span class="muted small">@${esc(ig.username)} · ${S.slides.length > IG_MAX ? `first ${IG_MAX}` : `all ${S.slides.length}`} slides, uses the caption above${ig.direct ? ", posts right away" : ""}</span>` : ""}</label>
      <label class="cz-row" style="margin-top:8px"><input type="checkbox" data-to="twitter" ${x ? "" : "disabled"} ${x && S.to.twitter ? "checked" : ""}> <b>X</b>${x ? ` <span class="muted small">@${esc(x.username)}</span>` : ""}</label>
      ${x ? `<div class="cz-x" ${S.to.twitter ? "" : "hidden"}>
        <p class="muted small" style="margin:10px 0 6px">Slides on X (up to ${X_MAX})</p><div class="cz-row" id="cz-xpick"></div>
        <label class="field" style="margin-top:10px"><span>X text <span class="muted small" id="cz-xn"></span></span><textarea class="in" id="cz-xcap" rows="4">${esc(S.xCaption)}</textarea></label></div>` : ""}
      <div class="cz-row" style="margin-top:12px"><label class="cz-row"><input type="radio" name="cz-when" value="" ${S.when ? "" : "checked"}> Post now</label>
        <label class="cz-row"><input type="radio" name="cz-when" value="later" ${S.when ? "checked" : ""}> Schedule</label>
        <input class="in" type="datetime-local" id="cz-at" min="${min}" value="${esc(S.when)}" ${S.when ? "" : "hidden"} style="flex:1 1 200px"></div>
      <div class="cz-row" style="margin-top:12px"><button class="btn primary" type="button" id="cz-send" ${ig || x ? "" : "disabled"}>${S.when ? "Schedule" : "Post now"}</button></div>
      <div id="cz-res"></div>`;
    xPicker(); drawResults();
    const xn = () => { const n = $("#cz-xn"); if (n) { const len = [...S.xCaption].length; n.textContent = `${len} / 280`; n.style.color = len > 280 ? "#ef5a5a" : ""; } };
    xn();
    box.oninput = (e) => {
      if (e.target.id === "cz-xcap") { S.xCaption = e.target.value; xn(); }
      if (e.target.id === "cz-at") S.when = e.target.value;
    };
    box.onchange = (e) => {
      const t = e.target;
      if (t.dataset.to) { S.to[t.dataset.to] = t.checked; if (t.dataset.to === "twitter") box.querySelector(".cz-x")?.toggleAttribute("hidden", !t.checked); }
      if (t.name === "cz-when") {
        const later = t.value === "later", at = $("#cz-at");
        at.hidden = !later; if (later && !at.value) at.value = defaultTime();
        S.when = later ? at.value : ""; $("#cz-send").textContent = later ? "Schedule" : "Post now";
      }
    };
    $("#cz-send").onclick = send;
  }

  function drawResults() {
    const box = $("#cz-res"); if (!box) return;
    box.innerHTML = S.results.length ? `<ul class="cz-res">${S.results.map((r) => `<li><b>${r.name}</b> <span class="cz-st cz-st-${r.status}">${esc(STATUS[r.status] ?? r.status)}</span>${r.url ? ` <a href="${esc(r.url)}" target="_blank" rel="noopener">Open</a>` : ""}${r.error ? `<br><span class="muted small">${esc(r.error)}</span>` : ""}</li>`).join("")}</ul>` : "";
  }

  async function uploadJpeg(bytes, name) {
    const blob = new Blob([bytes], { type: "image/jpeg" });
    try {
      const { uploadUrl, publicUrl } = await api("presign", { filename: name, contentType: "image/jpeg", size: blob.size });
      const r = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: blob });
      if (!r.ok) throw new Error(`Upload failed (${r.status})`);
      return publicUrl;
    } catch (err) {
      // Backup route, same as the Post page: the dashboard's own social-media bucket.
      if (!supabaseUrl || !getToken) throw err;
      const path = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}-${name}`;
      const r = await fetch(`${supabaseUrl}/storage/v1/object/social-media/${path}`, {
        method: "POST", headers: { Authorization: `Bearer ${await getToken()}`, apikey: anonKey, "Content-Type": "image/jpeg", "x-upsert": "false" }, body: blob,
      });
      if (!r.ok) throw new Error("The slides didn't upload. Check your connection and try again.");
      return `${supabaseUrl}/storage/v1/object/public/social-media/${path}`;
    }
  }

  async function send() {
    if (S.busy) return;
    const ig = S.to.instagram && S.accounts.find((a) => a.platform === "instagram");
    const x = S.to.twitter && S.accounts.find((a) => a.platform === "twitter");
    if (!ig && !x) { toast("Tick Instagram or X first.", true); return; }
    if (x && !S.xCaption.trim()) { toast("Write the X text first.", true); return; }
    if (x && [...S.xCaption].length > 280) { toast("The X text is over 280 characters.", true); return; }
    if (ig && S.caption.length > 2200) { toast("The Instagram caption is over 2,200 characters.", true); return; }
    if (ig && ig.direct && S.when) { toast("Instagram can only post right away from here. Choose Post now, or untick Instagram.", true); return; }
    if (ig && S.slides.length < 2) { toast("An Instagram carousel needs at least 2 slides.", true); return; }
    let when = null;
    if (S.when) { const t = new Date(S.when); if (Number.isNaN(+t) || +t < Date.now() + 60_000) { toast("Pick a time at least a minute from now.", true); return; } when = t.toISOString(); }
    const btn = $("#cz-send"); S.busy = true; btn.disabled = true;
    S.results = [...(ig ? [{ key: "instagram", name: "Instagram", status: "pending" }] : []), ...(x ? [{ key: "twitter", name: "X", status: "pending" }] : [])];
    drawResults();
    try {
      btn.textContent = "Drawing slides…";
      const imgs = await render();
      let urls;
      if (demo) urls = imgs.map((_, i) => `https://example.com/slide-${i + 1}.jpg`);
      else {
        const need = new Set([...(ig ? imgs.slice(0, IG_MAX).map((_, i) => i) : []), ...(x ? S.xPick : [])]);
        urls = [];
        let done = 0;
        for (const i of [...need].sort((a, b) => a - b)) {
          btn.textContent = `Uploading ${++done} of ${need.size}…`;
          urls[i] = await uploadJpeg(imgs[i].bytes, `${slug(S.post.title)}-${String(i + 1).padStart(2, "0")}.jpg`);
        }
      }
      btn.textContent = when ? "Scheduling…" : "Posting…";
      const jobs = [];
      const igUrls = imgs.slice(0, IG_MAX).map((_, i) => urls[i]);
      if (ig) jobs.push(["instagram", ig.direct ? { direct: true, mediaUrls: igUrls, caption: S.caption }
        : { targets: [{ platform: "instagram", accountId: ig.id, caption: S.caption }], media: igUrls.map((url) => ({ url, type: "image" })), when, description: S.caption }]);
      if (x) jobs.push(["twitter", { channelId: x.id, text: S.xCaption.trim(), images: S.xPick.map((i) => urls[i]), when }]);
      await Promise.all(jobs.map(async ([key, body]) => {
        const r = S.results.find((e) => e.key === key);
        const call = key === "twitter" ? bufferApi : api;
        try {
          const res = demo ? { id: "demo", status: when ? "scheduled" : "published", platforms: [{ status: when ? "scheduled" : "published", url: null }] }
            : body.direct ? await igDirect(body, r) : await call("publish", body);
          apply(r, res);
          if (!when && res.id && !demo && !body.direct && ["pending", "publishing", "processing"].includes(r.status)) poll(r, res.id, 0, call);
        } catch (err) { Object.assign(r, { status: "failed", error: err.message }); }
        drawResults();
      }));
      const ok = S.results.filter((r) => r.status !== "failed").length;
      toast(ok ? (when ? "Scheduled." : "Sent. Check the status under Post.") : "Nothing went out. See the errors under Post.", !ok);
    } catch (err) {
      S.results.forEach((r) => { if (r.status === "pending") Object.assign(r, { status: "failed", error: err.message }); });
      drawResults(); toast(err.message || "Couldn't post the carousel.", true);
    } finally { S.busy = false; btn.disabled = false; btn.textContent = S.when ? "Schedule" : "Post now"; }
  }
  // Instagram straight through Meta: make the carousel container, wait until Instagram has it, publish.
  async function igDirect(body, r) {
    const { containerId } = await api("ig-carousel", { mediaUrls: body.mediaUrls, caption: body.caption });
    Object.assign(r, { status: "publishing" }); drawResults();
    for (let i = 0; i < 40; i++) {
      const st = await api("ig-status", { containerId });
      if (st.status === "FINISHED") break;
      if (st.status === "ERROR" || st.status === "EXPIRED") throw new Error(`Instagram couldn't use the slides${st.detail ? ` (${st.detail})` : ""}.`);
      if (i === 39) throw new Error("Instagram is taking too long. Check your profile in a few minutes before trying again.");
      await new Promise((ok) => setTimeout(ok, 3000));
    }
    const done = await api("ig-publish", { containerId });
    return { id: done.id, status: "published", url: done.url ?? null };
  }
  function apply(r, res) {
    const p = res.platforms?.[0] ?? res;
    Object.assign(r, { status: p.status ?? res.status ?? "pending", url: p.url ?? null, error: p.error ?? null, id: res.id });
  }
  async function poll(r, id, tries = 0, call = api) {
    if (tries > 20) return;
    await new Promise((ok) => setTimeout(ok, tries < 5 ? 3000 : 8000));
    try { apply(r, await call("status", { postId: id })); drawResults(); } catch { /* try again */ }
    if (["pending", "publishing", "processing"].includes(r.status)) poll(r, id, tries + 1, call);
  }

  return { reset() {} };
}
