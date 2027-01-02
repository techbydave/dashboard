// "Growth routine": the recurring checks that keep TechByDave found by Google, Bing and AI search,
// and trusted by readers. Each item resets on its own schedule (week, month or quarter).

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const CHECK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// `href` starting with # opens a page of this dashboard; anything else opens in a new tab.
export const ROUTINE = [
  { cadence: "week", title: "This week", reset: "Resets every Monday", items: [
    { id: "w-gsc", when: "Monday", title: "Check Google Search Console", why: "Indexed pages, the searches that show your site, and any errors.", href: "https://search.google.com/search-console?resource_id=sc-domain:techbydave.com", cta: "Open Search Console" },
    { id: "w-bing", when: "Monday", title: "Check Bing Webmaster Tools", why: "Keywords and AI Performance. Bing feeds ChatGPT search and Copilot.", href: "https://www.bing.com/webmasters", cta: "Open Bing" },
    { id: "w-posts", when: "2–3 times", title: "Publish 2–3 posts with your own take", why: "Regular, original posts are what Google and Bing reward most. Add your photos and a verdict.", href: "#blog", cta: "Blog maker" },
    { id: "w-flip", when: "After each post", title: "Add new posts to Flipboard", why: "Flipboard doesn't pick them up on its own. Use the Share to Flipboard list.", href: "#blog", cta: "Share to Flipboard" },
    { id: "w-reddit", when: "Mon, Wed, Fri", title: "Answer 3 questions on Reddit", why: "Real help in r/gadgets, r/Dashcam, r/projectors. Link a review only when it answers the question.", href: "https://www.reddit.com/r/gadgets/new/", cta: "Open Reddit" },
    { id: "w-press", when: "Tuesday", title: "Answer 2 reporter requests", why: "Qwoted or Featured. 3–5 sentences, your take and one real detail.", href: "https://app.qwoted.com/opportunities", cta: "Open Qwoted" },
    { id: "w-short", when: "Thursday", title: "Post one Short that points to a review", why: "End it with \"full review on techbydave.com\" and put the link first in the description.", href: "#post", cta: "Post to socials" },
    { id: "w-news", when: "Sunday", title: "Send TechByDave Weekly", why: "People who search \"TechByDave\" by name are what gets you into Google's preferred sources.", href: "https://app.kit.com/campaigns", cta: "Open Kit" },
  ] },
  { cadence: "month", title: "This month", reset: "Resets on the 1st", items: [
    { id: "m-brands", title: "Pitch 3 brands for review units", why: "Every unit becomes a review, a Short and a newsletter item.", href: "#deals", cta: "Brand deals" },
    { id: "m-update", title: "Update prices and verdicts on older posts", why: "Fix expired deals and released products. A stale page costs trust.", href: "#blog", cta: "Blog maker" },
    { id: "m-preferred", title: "Check Google preferred sources", why: "When techbydave.com shows up, ask Claude to add the \"Add as preferred source\" button.", href: "https://google.com/preferences/source?q=techbydave.com", cta: "Check now" },
    { id: "m-links", title: "Look at who links to you", why: "Bing's Backlinks report. Thank people who link, and note sites worth pitching.", href: "https://www.bing.com/webmasters/backlinks", cta: "Open Backlinks" },
  ] },
  { cadence: "quarter", title: "This quarter", reset: "Resets every 3 months", items: [
    { id: "q-audit", title: "Re-run the site audit", why: "Ask Claude to run it and compare with the 79/100 score from Jan 1, 2027.", href: "", cta: "" },
    { id: "q-about", title: "Refresh your About and editorial pages", why: "How you test, what you've reviewed, and how review units are disclosed.", href: "https://techbydave.com/about.html", cta: "View About page" },
    { id: "q-topics", title: "Review your topic clusters", why: "Which topics get searches and clicks? Plan the next posts around those.", href: "#search", cta: "Google Search" },
  ] },
];

const pad = (n) => String(n).padStart(2, "0");
function weekStartIso(iso) {
  const d = new Date(`${iso}T12:00:00Z`); const dow = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}
export function periodOf(cadence, today) {
  const [y, m] = today.split("-").map(Number);
  if (cadence === "week") return `W${weekStartIso(today)}`;
  if (cadence === "month") return `M${y}-${pad(m)}`;
  return `Q${y}-${Math.floor((m - 1) / 3) + 1}`;
}
const key = (item, period) => `${item}|${period}`;

// How many routine items are still open right now (for the Overview "Needs you" list).
export function routineLeft(ticks, today) {
  const done = new Set((ticks || []).map((t) => key(t.item, t.period)));
  let left = 0, total = 0;
  for (const g of ROUTINE) { const p = periodOf(g.cadence, today); for (const it of g.items) { total++; if (!done.has(key(it.id, p))) left++; } }
  return { left, total, weekLeft: ROUTINE[0].items.filter((it) => !done.has(key(it.id, periodOf("week", today)))).length };
}

export const ROUTINE_CSS = `
.rt-head{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-bottom:16px}
.rt-stat{background:var(--panel);border:1px solid var(--line);border-radius:var(--r);padding:14px 16px;display:grid;gap:6px}
.rt-stat .k{font-size:.78rem;color:var(--mute)}
.rt-stat b{font-size:1.5rem;line-height:1}
.rt-stat b small{font-size:.9rem;color:var(--mute);font-weight:600}
.rt-bar{height:6px;border-radius:99px;background:var(--panel-2);overflow:hidden}
.rt-bar i{display:block;height:100%;background:var(--beacon);border-radius:inherit;transition:width .3s}
.rt-group{margin-bottom:16px}
.rt-group header{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:10px}
.rt-group h2{margin:0;font-size:1.05rem}
.rt-list{display:grid;gap:8px;list-style:none;margin:0;padding:0}
.rt-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:4px 12px;align-items:start;padding:12px;border-radius:12px;border:1px solid var(--line);background:var(--panel-2)}
.rt-row .rt-t{display:grid;gap:2px;min-width:0}
.rt-row .rt-t b{font-weight:600}
.rt-when{font:700 .66rem var(--body);padding:2px 7px;border-radius:6px;background:var(--panel);border:1px solid var(--line);color:var(--mute);margin-left:6px;vertical-align:2px;white-space:nowrap}
.rt-row .btn{white-space:nowrap}
@media (max-width:640px){.rt-head{gap:8px}.rt-stat{padding:10px 12px}.rt-stat b{font-size:1.2rem}.rt-row{grid-template-columns:auto minmax(0,1fr)}.rt-row .btn{grid-column:2;justify-self:start}}
`;

export function createRoutine({ root, store, toast, onChange }) {
  let done = new Set(), today = "", loaded = false;

  function groupHtml(g) {
    const p = periodOf(g.cadence, today);
    const n = g.items.filter((it) => done.has(key(it.id, p))).length;
    const rows = g.items.map((it) => {
      const on = done.has(key(it.id, p));
      const ext = it.href && !it.href.startsWith("#");
      const link = it.href ? `<a class="btn ghost sm" href="${esc(it.href)}"${ext ? ' target="_blank" rel="noopener"' : ""}>${esc(it.cta)}</a>` : "";
      return `<li class="rt-row check-row${on ? " done" : ""}">
        <button class="check" type="button" data-rt="${esc(it.id)}" data-period="${esc(p)}" aria-pressed="${on}" aria-label="${on ? "Mark not done" : "Mark done"}: ${esc(it.title)}">${CHECK}</button>
        <div class="rt-t"><b><span class="strike">${esc(it.title)}</span>${it.when ? `<span class="rt-when">${esc(it.when)}</span>` : ""}</b><span class="muted small">${esc(it.why)}</span></div>
        ${link}</li>`;
    }).join("");
    return `<section class="panel rt-group"><header><h2>${esc(g.title)}</h2><span class="muted small">${n}/${g.items.length} done · ${esc(g.reset)}</span></header><ul class="rt-list">${rows}</ul></section>`;
  }

  function statHtml(g) {
    const p = periodOf(g.cadence, today);
    const n = g.items.filter((it) => done.has(key(it.id, p))).length, t = g.items.length;
    return `<div class="rt-stat"><span class="k">${esc(g.title)}</span><b>${n}<small>/${t}</small></b>
      <div class="rt-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${t}" aria-valuenow="${n}" aria-label="${esc(g.title)} done"><i style="width:${Math.round((n / t) * 100)}%"></i></div></div>`;
  }

  function draw() {
    root.innerHTML = `<div class="rt-head">${ROUTINE.map(statHtml).join("")}</div>${ROUTINE.map(groupHtml).join("")}
      <p class="muted small">These keep TechByDave found on Google, Bing and AI search, and trusted by readers. The full plan is in your "TechByDave SEO and growth setup" doc.</p>`;
  }

  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-rt]"); if (!b) return;
    const k = key(b.dataset.rt, b.dataset.period), on = !done.has(k);
    if (on) done.add(k); else done.delete(k);
    draw();
    try { await store.setRoutineTick(b.dataset.rt, b.dataset.period, on); onChange?.(ticks()); }
    catch (err) { if (on) done.delete(k); else done.add(k); draw(); toast(err.message || "Couldn't save that. Try again."); }
  });

  const ticks = () => [...done].map((k) => { const [item, period] = k.split("|"); return { item, period }; });

  return {
    async load(day) {
      today = day;
      if (!loaded) { done = new Set((await store.routineTicks()).map((t) => key(t.item, t.period))); loaded = true; onChange?.(ticks()); }
      draw();
    },
  };
}
