// TechByDave Dashboard
//   Live: config.js has Supabase settings -> email + password sign-in, your real numbers.
//   Demo: no settings yet (or ?demo) -> sample numbers, clearly labelled.

import { series, dailyFilled, growth, periodCompare, lastEntryDay, compact, signed, monthGrid, addDays, daysBetween, todayIn, sum, valueOn } from "./metrics.js";
import { areaChart, sparkline, bars, gauge, tableHTML } from "./charts.js";
import { loadContent } from "./content.js";
import { demoRows, demoIdeas, demoContent, demoSearchTop, demoDeals, demoLeads } from "./demo.js";
import { DEAL_STAGES, DEAL_KINDS, CLOSED, dealAlert, dealTotals, nextStage, money } from "./deals.js";
import { GOAL_KINDS, DEFAULT_GOALS, weekStart, goalProgress } from "./goals.js";
import { createDraftEditor } from "./needsyou.js";
import { createNotes } from "./notes.js";
import { createMail, fetchUnread } from "./mail.js?v=20261217";
import { createLearn } from "./learn.js";
import { createRoutine, routineLeft, ROUTINE_CSS } from "./routine.js?v=1";
import { sessionAt, session } from "./learn-plan.js";
import { logoTile } from "./logos.js";
import { localChatDb, createChat } from "./chat.js";
import { createPoster } from "./post.js";
import { createCarousel } from "./carousel.js?v=7";
import { createBlogMaker, BLOGMAKER_CSS } from "./blogmaker.js?v=6";
import { createScripts, SCRIPTS_CSS } from "./scripts.js?v=1";
import { WC_SOURCE, WC_SITE, WC_LINKS, WC_NUMBERS, WC_STAGES, WC_OFFER, isClientWork, LEAD_STAGES, STAGE_NAME, PRIORITIES, PRIORITY_NAME, PROBLEMS, LOG_ACTIONS,
  leadAlert, focus, pipeline, filterLeads, applyLog, nextLeadStage, logLine, plusDays } from "./webcreator.js";

const TZ = "America/Toronto";
const cfg = window.DASH_CONFIG || {};
const FORCE_DEMO = new URLSearchParams(location.search).has("demo");
const CONFIGURED = Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey);
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------------------------------------------------------------------------
// Light / dark theme (same toggle as techbydave.com). The choice is saved on this device.
// ---------------------------------------------------------------------------
function syncThemeUi() {
  const t = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  const label = document.getElementById("theme-label");
  if (label) label.textContent = t;
  document.getElementById("theme-toggle")?.setAttribute("aria-label", `Switch to ${t === "dark" ? "light" : "dark"} mode`);
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", t === "light" ? "#f2f4fa" : "#070a14");
}
function flipTheme() {
  const root = document.documentElement;
  const next = root.getAttribute("data-theme") === "light" ? "dark" : "light";
  root.setAttribute("data-theme", next);
  try { localStorage.setItem("tbd-theme", next); } catch { /* private mode */ }
  syncThemeUi();
}
document.getElementById("theme-toggle")?.addEventListener("click", (e) => {
  if (!document.startViewTransition || REDUCED) return flipTheme();
  const r = e.currentTarget.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document.startViewTransition(flipTheme).ready.then(() => {
    document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
      { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)", pseudoElement: "::view-transition-new(root)" });
  });
});
syncThemeUi();

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (day, o) => new Date(day + "T00:00:00Z").toLocaleDateString("en-CA", { timeZone: "UTC", ...o });
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));

const PLATFORMS = [
  { id: "tiktok", name: "TikTok", mono: "TT", manual: true, metric: "followers", unit: "followers" },
  { id: "instagram", name: "Instagram", mono: "IG", manual: false, metric: "followers", unit: "followers" },
  { id: "youtube", name: "YouTube", mono: "YT", manual: false, metric: "followers", unit: "subscribers" },
  { id: "x", name: "X", mono: "X", manual: true, metric: "followers", unit: "followers" },
  { id: "pinterest", name: "Pinterest", mono: "PI", manual: true, metric: "followers", unit: "followers" },
  { id: "newsletter", name: "Newsletter", mono: "NL", manual: false, metric: "subscribers", unit: "subscribers" },
];
const STAGES = [["idea", "Ideas"], ["planned", "Planned"], ["filming", "Making it"], ["posted", "Posted"]];

// ---------------------------------------------------------------------------
// Data stores
// ---------------------------------------------------------------------------
function lsGet(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }

class DemoStore {
  demo = true;
  constructor() { this.today = todayIn(TZ); }
  async session() { return { email: "demo@techbydave.com" }; }
  async isAdmin() { return true; }
  async signOut() {}
  async metrics() {
    const extra = lsGet("tbd-demo-checkins", []);
    const map = new Map(demoRows(this.today).map((r) => [`${r.day}|${r.source}|${r.metric}`, r]));
    for (const r of extra) map.set(`${r.day}|${r.source}|${r.metric}`, r);
    return [...map.values()];
  }
  async saveMetrics(rows) { lsSet("tbd-demo-checkins", [...lsGet("tbd-demo-checkins", []), ...rows]); }
  async ideas() { const v = lsGet("tbd-demo-ideas", null); if (v) return v; const s = demoIdeas(this.today); lsSet("tbd-demo-ideas", s); return s; }
  async saveIdea(idea) { const all = await this.ideas(); const i = all.findIndex((x) => x.id === idea.id); if (i >= 0) all[i] = idea; else all.push(idea); lsSet("tbd-demo-ideas", all); return idea; }
  async deleteIdea(id) { lsSet("tbd-demo-ideas", (await this.ideas()).filter((x) => x.id !== id)); }
  async searchTop() { return demoSearchTop(this.today); }
  async deals() { const v = lsGet("tbd-demo-deals", null); if (v) return v; const s = demoDeals(this.today); lsSet("tbd-demo-deals", s); return s; }
  async saveDeal(d) { const all = await this.deals(); const i = all.findIndex((x) => x.id === d.id); if (i >= 0) all[i] = d; else all.push(d); lsSet("tbd-demo-deals", all); return d; }
  async deleteDeal(id) { lsSet("tbd-demo-deals", (await this.deals()).filter((x) => x.id !== id)); }
  async leads() { const v = lsGet("tbd-demo-leads", null); if (v) return v; const s = demoLeads(this.today); lsSet("tbd-demo-leads", s); return s; }
  async saveLead(l) { const all = await this.leads(); const i = all.findIndex((x) => x.id === l.id); const row = { ...l, updated_at: new Date().toISOString() }; if (i >= 0) all[i] = row; else all.push(row); lsSet("tbd-demo-leads", all); return row; }
  async deleteLead(id) { lsSet("tbd-demo-leads", (await this.leads()).filter((x) => x.id !== id)); }
  async goals() { const v = lsGet("tbd-demo-goals", null); if (v) return v; const s = DEFAULT_GOALS.map((g) => ({ ...g, id: uid() })); lsSet("tbd-demo-goals", s); return s; }
  async saveGoals(list) { lsSet("tbd-demo-goals", list); return list; }
  async deleteGoal(id) { lsSet("tbd-demo-goals", (await this.goals()).filter((x) => x.id !== id)); }
  async ticks() { return lsGet("tbd-demo-ticks", []); }
  async learnTicks() { return lsGet("tbd-demo-learn", []); }
  async setLearnTick(day, on) { const all = new Set(lsGet("tbd-demo-learn", [])); if (on) all.add(day); else all.delete(day); lsSet("tbd-demo-learn", [...all]); }
  async routineTicks() { return lsGet("tbd-demo-routine", []); }
  async setRoutineTick(item, period, on) { const all = lsGet("tbd-demo-routine", []).filter((t) => !(t.item === item && t.period === period)); if (on) all.push({ item, period }); lsSet("tbd-demo-routine", all); }
  async notes() { return lsGet("tbd-demo-notes", null) ?? [{ id: "n1", title: "Welcome to Notes", pinned: true, updated_at: new Date().toISOString(), body: "# Your notebook\n- Plans, scripts, DMs, ideas\n- **Bold** and lists work\n\n```\nCode blocks get a Copy button, handy for DMs.\n```" }]; }
  async saveNote(n) { const all = (await this.notes()).filter((x) => x.id !== n.id); all.push(n); lsSet("tbd-demo-notes", all); return n; }
  async deleteNote(id) { lsSet("tbd-demo-notes", (await this.notes()).filter((x) => x.id !== id)); }
  async saveTick(t) { const all = (await this.ticks()).filter((x) => !(x.goal_id === t.goal_id && x.week === t.week)); all.push(t); lsSet("tbd-demo-ticks", all); return t; }
}

// A table that hasn't been created yet shouldn't break the whole dashboard.
const missingTable = (error) => /does not exist|schema cache|PGRST205|42P01/i.test(`${error?.code} ${error?.message}`);

class LiveStore {
  demo = false;
  async init() {
    const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm");
    this.db = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
    this.db.auth.onAuthStateChange((event) => { if (event === "PASSWORD_RECOVERY") showReset(); });
  }
  async session() { const { data } = await this.db.auth.getSession(); return data.session?.user || null; }
  async signIn(email, password) { const { error } = await this.db.auth.signInWithPassword({ email, password }); if (error) throw error; }
  async resetPassword(email) { const { error } = await this.db.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }); if (error) throw error; }
  async updatePassword(password) { const { error } = await this.db.auth.updateUser({ password }); if (error) throw error; }
  async isAdmin() { const { data, error } = await this.db.rpc("is_admin"); if (error) throw error; return data === true; }
  async signOut() { await this.db.auth.signOut(); }
  async token() { const { data } = await this.db.auth.getSession(); return data.session?.access_token || ""; }
  async metrics(from) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await this.db.from("metrics").select("day,source,metric,value").gte("day", from).order("day").range(i, i + 999);
      if (error) throw error;
      out.push(...data);
      if (data.length < 1000) return out;
    }
  }
  async saveMetrics(rows) { const { error } = await this.db.from("metrics").upsert(rows); if (error) throw error; }
  async ideas() { const { data, error } = await this.db.from("ideas").select("*").order("created_at"); if (error) throw error; return data; }
  async saveIdea(idea) { const { data, error } = await this.db.from("ideas").upsert(idea).select().single(); if (error) throw error; return data; }
  async deleteIdea(id) { const { error } = await this.db.from("ideas").delete().eq("id", id); if (error) throw error; }
  async deals() {
    const { data, error } = await this.db.from("deals").select("*").order("created_at");
    if (error) { if (missingTable(error)) { state.setupNeeded = true; return []; } throw error; }
    return data;
  }
  async saveDeal(d) { const { data, error } = await this.db.from("deals").upsert({ ...d, updated_at: new Date().toISOString() }).select().single(); if (error) throw error; return data; }
  async deleteDeal(id) { const { error } = await this.db.from("deals").delete().eq("id", id); if (error) throw error; }
  async leads() {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await this.db.from("wc_leads").select("*").order("position").range(i, i + 999);
      if (error) { if (missingTable(error)) { state.wcSetupNeeded = true; return []; } throw error; }
      out.push(...data);
      if (data.length < 1000) return out;
    }
  }
  async saveLead(l) { const { data, error } = await this.db.from("wc_leads").upsert({ ...l, updated_at: new Date().toISOString() }).select().single(); if (error) throw error; return data; }
  async deleteLead(id) { const { error } = await this.db.from("wc_leads").delete().eq("id", id); if (error) throw error; }
  async goals() {
    const { data, error } = await this.db.from("goals").select("*").order("position").order("created_at");
    if (error) { if (missingTable(error)) { state.setupNeeded = true; return []; } throw error; }
    return data;
  }
  async saveGoals(list) { if (!list.length) return []; const { data, error } = await this.db.from("goals").upsert(list).select(); if (error) throw error; return data; }
  async deleteGoal(id) { const { error } = await this.db.from("goals").delete().eq("id", id); if (error) throw error; }
  async ticks(week) {
    const { data, error } = await this.db.from("goal_ticks").select("*").gte("week", week);
    if (error) { if (missingTable(error)) return []; throw error; }
    return data;
  }
  async saveTick(t) { const { data, error } = await this.db.from("goal_ticks").upsert(t).select().single(); if (error) throw error; return data; }
  async learnTicks() {
    const { data, error } = await this.db.from("learn_ticks").select("day");
    if (error) { if (missingTable(error)) throw new Error("Learn needs a quick database update (see the README)."); throw error; }
    return data.map((r) => r.day);
  }
  async setLearnTick(day, on) {
    const { error } = on ? await this.db.from("learn_ticks").upsert({ day }) : await this.db.from("learn_ticks").delete().eq("day", day);
    if (error) throw error;
  }
  async routineTicks() {
    const { data, error } = await this.db.from("routine_ticks").select("item, period");
    if (error) { if (missingTable(error)) throw new Error("The growth routine needs a quick database update (see the README)."); throw error; }
    return data;
  }
  async setRoutineTick(item, period, on) {
    const { error } = on ? await this.db.from("routine_ticks").upsert({ item, period }) : await this.db.from("routine_ticks").delete().eq("item", item).eq("period", period);
    if (error) throw error;
  }
  async notes() {
    const { data, error } = await this.db.from("notes").select("*").order("updated_at", { ascending: false });
    if (error) { if (missingTable(error)) throw new Error("Notes need a quick database update (see the README)."); throw error; }
    return data;
  }
  async saveNote(n) { const { data, error } = await this.db.from("notes").upsert(n).select().single(); if (error) throw error; return data; }
  async deleteNote(id) { const { error } = await this.db.from("notes").delete().eq("id", id); if (error) throw error; }
  async searchTop() {
    const { data, error } = await this.db.from("search_top").select("*").order("clicks", { ascending: false }).order("impressions", { ascending: false });
    if (error) { console.warn("search_top:", error.message); return []; } // table not created yet
    return data;
  }
}

let store = null;
const state = { view: "overview", days: lsGet("tbd-range", 30), rows: [], ideas: [], content: [], contentNote: "", searchTop: [], cal: null, user: null,
  deals: [], goals: [], ticks: [], showClosed: false, setupNeeded: false,
  leads: [], wcTab: lsGet("tbd-wc-tab", "active"), wcQ: "", wcPri: "", wcShow: 30, wcSetupNeeded: false };

// ---------------------------------------------------------------------------
// Small UI helpers
// ---------------------------------------------------------------------------
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2800);
}
// Little trend charts: pill bars in the Brass look, a line in Midnight.
const spark = (data, o) => (document.documentElement.dataset.look === "flux" ? bars(data, { w: 200, h: o.h }) : sparkline(data, o));
function greeting() { const h = new Date().getHours(); return h < 5 ? "Up late, Dave?" : h < 12 ? "Good morning, Dave" : h < 18 ? "Good afternoon, Dave" : "Good evening, Dave"; }
function deltaChip(v, { pct = false, suffix = "" } = {}) {
  if (v == null || isNaN(v)) return `<span class="delta flat">No change data</span>`;
  const dir = v > 0 ? "up" : v < 0 ? "down" : "flat";
  const arrow = dir === "up" ? "▲" : dir === "down" ? "▼" : "•";
  return `<span class="delta ${dir}"><i aria-hidden="true">${arrow}</i>${signed(v, pct)}${suffix}</span>`;
}
function relDay(day, today) {
  const n = daysBetween(today, day);
  if (n === 0) return "Today"; if (n === 1) return "Tomorrow"; if (n === -1) return "Yesterday";
  if (n > 1 && n < 7) return fmt(day, { weekday: "long" });
  return fmt(day, { month: "short", day: "numeric" });
}

// Daily running value (e.g. followers) across a range, carrying the last known value forward.
function runningDaily(pts, from, to) {
  const out = []; let j = 0, last = null;
  while (j < pts.length && pts[j].day < from) last = pts[j++].value;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    while (j < pts.length && pts[j].day <= d) last = pts[j++].value;
    out.push({ day: d, value: last });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------
function range() { const to = todayIn(TZ); return { from: addDays(to, -(state.days - 1)), to }; }

function renderOverview() {
  const { from, to } = range();
  const rows = state.rows;

  // Audience: every platform's latest followers/subscribers added up
  const per = PLATFORMS.map((p) => {
    const pts = series(rows, p.id, p.metric);
    return { p, pts, g: growth(rows, p.id, p.metric, from, to), daily: runningDaily(pts, from, to) };
  });
  const have = per.filter((x) => x.g.now != null);
  const audience = sum(have.map((x) => ({ value: x.g.now })));
  const audienceChange = have.every((x) => x.g.change != null) ? sum(have.map((x) => ({ value: x.g.change }))) : null;
  const audienceDaily = per[0].daily.map((d, i) => ({ day: d.day, value: sum(per.map((x) => ({ value: x.daily[i].value ?? 0 }))) }));

  const visits = periodCompare(rows, "website", "visits", from, to);
  const visitsDaily = dailyFilled(rows, "website", "visits", from, to);
  const news = per.find((x) => x.p.id === "newsletter");
  const posts = state.content.filter((e) => e.type === "post");
  const postsNow = posts.filter((e) => e.day >= from && e.day <= to).length;
  const postsPrev = posts.filter((e) => e.day >= addDays(from, -state.days) && e.day < from).length;
  const draftsWaiting = state.content.filter((e) => e.type === "draft").length;

  const tiles = [
    { label: "Total audience", value: have.length ? compact(audience) : "–", delta: deltaChip(audienceChange), sub: `across ${have.length} of ${PLATFORMS.length} channels`, spark: audienceDaily.filter((d) => d.value) },
    { label: "Website visits", value: compact(visits.cur), delta: deltaChip(visits.pct, { pct: true }), sub: `vs previous ${state.days} days`, spark: visitsDaily },
    { label: "Newsletter", value: news.g.now != null ? compact(news.g.now) : "–", delta: deltaChip(news.g.change), sub: "active subscribers", spark: news.daily.filter((d) => d.value != null) },
    { label: "Posts published", value: String(postsNow), delta: deltaChip(postsNow - postsPrev), sub: `${draftsWaiting} draft${draftsWaiting === 1 ? "" : "s"} waiting`, spark: [] },
  ];
  $("#kpis").innerHTML = tiles.map((t, i) => `
    <article class="kpi" style="--i:${i}">
      <div class="kpi-top"><span class="kpi-label">${t.label}</span>${t.delta}</div>
      <div class="kpi-num">${t.value}</div>
      <div class="kpi-foot"><span class="muted small">${t.sub}</span>${t.spark.length > 1 ? spark(t.spark, { w: 104, h: 30 }) : ""}</div>
    </article>`).join("");

  renderUpNext(to);
  renderBanner(to);
  renderGoals(to);
  renderNeedsYou(to);

  // Traffic chart
  const pv = sum(series(rows, "website", "pageviews", from, to));
  $("#traffic-total").textContent = compact(visits.cur);
  $("#traffic-sub").textContent = visits.cur
    ? `${compact(pv)} page views · ${compact(visits.cur / state.days)} visits a day on average`
    : "No website numbers yet. Add your Cloudflare key (see the README).";
  areaChart($("#traffic-chart"), visitsDaily, { label: "Website visits per day" });
  $("#traffic-table").innerHTML = tableHTML(visitsDaily, "Visits");

  // Platforms
  $("#platforms-sub").textContent = `Change over the last ${state.days} days`;
  $("#platforms").innerHTML = per.map(({ p, pts, g }, i) => {
    const inRange = pts.filter((d) => d.day >= addDays(from, -7) && d.day <= to);
    const last = pts[pts.length - 1];
    const how = p.manual ? "weekly check-in" : "automatic";
    return `<article class="plat" style="--i:${i}">
      <header>${logoTile(p)}<div><h3>${p.name}</h3><span class="muted small">${how}</span></div>${g.now != null ? deltaChip(g.change) : ""}</header>
      ${g.now != null
        ? `<div class="plat-num">${compact(g.now)}<span>${p.unit}</span></div>${spark(inRange, { w: 220, h: 44 })}
           <p class="muted small">Updated ${relDay(last.day, to).toLowerCase() === "today" ? "today" : fmt(last.day, { month: "short", day: "numeric" })}</p>`
        : `<div class="plat-empty">${p.manual ? `<button class="btn ghost sm" data-open="checkin">Add your first numbers</button>` : `<span class="muted small">Connects automatically once its key is added (see the README).</span>`}</div>`}
    </article>`;
  }).join("");
}

// ---------------------------------------------------------------------------
// Google Search (Search Console)
// ---------------------------------------------------------------------------
function renderSearch() {
  const { from, to } = range();
  const rows = state.rows;
  const has = rows.some((r) => r.source === "search");
  $("#search-empty").hidden = has;
  $("#search-body").hidden = !has;
  if (!has) {
    $("#search-empty").innerHTML = `<article class="panel search-empty">
      <h2>Connect Google Search Console</h2>
      <p class="muted">See which Google searches bring people to techbydave.com, how often your posts show up, and where they rank. It takes about 10 minutes, once.</p>
      <ol>
        <li>In Google Cloud, create a service account and download its JSON key.</li>
        <li>Turn on the <b>Google Search Console API</b> for that project.</li>
        <li>In Search Console → Settings → Users and permissions, add the service account's email (Restricted is enough).</li>
        <li>In the dashboard repo on GitHub, add the whole JSON file as the secret <code>GSC_SERVICE_ACCOUNT</code>.</li>
      </ol>
      <p class="muted small">The full steps are in the README. Numbers appear after the next automatic update (about 6am and 6pm).</p>
    </article>`;
    return;
  }
  // Google is ~2 days behind; compare like with like by shifting the window to the last day with data.
  const last = series(rows, "search", "clicks").at(-1)?.day || to;
  const end = last < to ? last : to, start = addDays(end, -(state.days - 1));
  const clicks = periodCompare(rows, "search", "clicks", start, end);
  const impr = periodCompare(rows, "search", "impressions", start, end);
  const pStart = addDays(start, -state.days), pEnd = addDays(start, -1);
  const ctr = impr.cur ? clicks.cur / impr.cur : null;
  const ctrPrev = impr.prev ? clicks.prev / impr.prev : null;
  const avgPos = (a, b) => { // impression-weighted average position
    const pos = series(rows, "search", "position", a, b), im = new Map(series(rows, "search", "impressions", a, b).map((d) => [d.day, d.value]));
    let w = 0, t = 0; for (const p of pos) { const k = im.get(p.day) || 0; w += k; t += p.value * k; }
    return w ? t / w : null;
  };
  const pos = avgPos(start, end), posPrev = avgPos(pStart, pEnd);
  const clicksDaily = dailyFilled(rows, "search", "clicks", start, end);
  const imprDaily = dailyFilled(rows, "search", "impressions", start, end);
  const posChange = pos != null && posPrev != null ? posPrev - pos : null; // positive = moved up the results
  const tiles = [
    { label: "Clicks", value: compact(clicks.cur), delta: deltaChip(clicks.pct, { pct: true }), sub: `vs previous ${state.days} days`, spark: clicksDaily },
    { label: "Impressions", value: compact(impr.cur), delta: deltaChip(impr.pct, { pct: true }), sub: "times you appeared in results", spark: imprDaily },
    { label: "Click-through rate", value: ctr != null ? (ctr * 100).toFixed(1) + "%" : "–", delta: deltaChip(ctr != null && ctrPrev != null ? Math.round((ctr - ctrPrev) * 1000) / 10 : null, { suffix: " pts" }), sub: "of people who saw you, clicked", spark: [] },
    { label: "Average position", value: pos != null ? pos.toFixed(1) : "–", delta: deltaChip(posChange != null ? Math.round(posChange * 10) / 10 : null, { suffix: posChange != null ? " spots" : "" }), sub: "lower is better · 1 is the top result", spark: [] },
  ];
  $("#search-kpis").innerHTML = tiles.map((t, i) => `
    <article class="kpi" style="--i:${i}">
      <div class="kpi-top"><span class="kpi-label">${t.label}</span>${t.delta}</div>
      <div class="kpi-num">${t.value}</div>
      <div class="kpi-foot"><span class="muted small">${t.sub}</span>${t.spark.length > 1 ? spark(t.spark, { w: 104, h: 30 }) : ""}</div>
    </article>`).join("");
  $("#clicks-total").textContent = compact(clicks.cur);
  $("#impr-total").textContent = compact(impr.cur);
  areaChart($("#clicks-chart"), clicksDaily, { label: "Clicks from Google per day" });
  areaChart($("#impr-chart"), imprDaily, { label: "Google impressions per day" });
  $("#clicks-table").innerHTML = tableHTML(clicksDaily, "Clicks");
  $("#impr-table").innerHTML = tableHTML(imprDaily, "Impressions");

  const top = state.searchTop;
  const period = top[0]?.period_end ? `Last 30 days to ${fmt(top[0].period_end, { month: "short", day: "numeric" })}` : "Last 30 days";
  $("#queries-sub").textContent = period; $("#pages-sub").textContent = period;
  const label = (kind, item) => kind === "page"
    ? `<a href="${esc(item)}" target="_blank" rel="noopener" title="${esc(item)}">${esc(item.replace(/^https?:\/\/[^/]+/, "") || "/")}</a>`
    : `<span title="${esc(item)}">${esc(item)}</span>`;
  const table = (kind, head) => {
    const list = top.filter((t) => t.kind === kind);
    if (!list.length) return `<p class="muted small">Nothing yet. Google needs a few searches before it lists them.</p>`;
    return `<table class="data-table rank-table"><thead><tr><th>${head}</th><th>Clicks</th><th>Shown</th><th>Position</th></tr></thead><tbody>${
      list.map((t) => `<tr><td>${label(kind, t.item)}</td><td>${compact(Number(t.clicks))}</td><td>${compact(Number(t.impressions))}</td><td>${Number(t.position).toFixed(1)}</td></tr>`).join("")}</tbody></table>`;
  };
  $("#top-queries").innerHTML = table("query", "Search");
  $("#top-pages").innerHTML = table("page", "Page");
}

function renderUpNext(today) {
  const soon = state.ideas.filter((i) => i.due && i.status !== "posted" && i.due >= today && i.due <= addDays(today, 14)).sort((a, b) => a.due.localeCompare(b.due));
  const overdue = state.ideas.filter((i) => i.due && i.status !== "posted" && i.due < today);
  const drafts = state.content.filter((e) => e.type === "draft").sort((a, b) => b.day.localeCompare(a.day));
  const items = [
    ...overdue.map((i) => `<button class="up-item warn" data-idea="${esc(i.id)}"><span class="when">Overdue</span><b>${esc(i.title)}</b><span class="tag">${esc(i.platform || "")}</span></button>`),
    ...soon.slice(0, 3).map((i) => `<button class="up-item" data-idea="${esc(i.id)}"><span class="when">${relDay(i.due, today)}</span><b>${esc(i.title)}</b><span class="tag">${esc(i.platform || "")}</span></button>`),
    ...drafts.slice(0, 3).map((d) => `<button class="up-item" data-draft="${esc(d.id)}"><span class="when">Draft</span><b>${esc(d.title)}</b><span class="tag ${draftTodo(d) ? "attn" : ""}">${draftLabel(d)}</span></button>`),
  ];
  const SHOW = 4, open = state.upAll || items.length <= SHOW + 1;
  $("#upnext").innerHTML = items.length ? (open ? items : items.slice(0, SHOW)).join("")
      + (open ? "" : `<button class="linkish small ny-more" type="button" data-up-all>Show ${items.length - SHOW} more</button>`)
    : `<div class="empty-mini"><b>All caught up.</b><span class="muted">Nothing due in the next two weeks.</span><button class="btn ghost sm" data-new-idea>Add an idea</button></div>`;
  if (state.contentNote) $("#upnext").insertAdjacentHTML("beforeend", `<p class="muted small note">${esc(state.contentNote)}</p>`);
}

function renderBanner(today) {
  const last = lastEntryDay(state.rows, PLATFORMS.filter((p) => p.manual).map((p) => p.id));
  const age = last ? daysBetween(last, today) : null;
  $("#banner").innerHTML = age == null || age >= 7
    ? `<div class="banner"><div><b>Weekly check-in due.</b> <span>${age == null ? "Add your TikTok, X and Pinterest numbers to start tracking them." : `Last one was ${age} days ago.`}</span></div><button class="btn primary sm" data-open="checkin">Do it now</button></div>`
    : "";
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------
function eventsByDay() {
  const map = new Map();
  const add = (e) => { if (!map.has(e.day)) map.set(e.day, []); map.get(e.day).push(e); };
  state.content.forEach(add);
  state.ideas.filter((i) => i.due).forEach((i) => add({ type: "idea", id: i.id, day: i.due, title: i.title, platform: i.platform, status: i.status }));
  const order = { post: 0, draft: 1, idea: 2 };
  for (const list of map.values()) list.sort((a, b) => order[a.type] - order[b.type]);
  return map;
}
const TYPE_LABEL = { post: "Post", draft: "Draft", idea: "Idea" };
// Ticking an idea in the day view moves it to the last stage ("posted"), shown as Done.
const DONE = "posted";
const CHECK_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ideaStateLabel = (status) => (status === DONE ? "Done" : STAGES.find((s) => s[0] === status)?.[1] || "");

async function toggleDone(btn) {
  const idea = state.ideas.find((x) => x.id === btn.dataset.check);
  if (!idea) return;
  const row = btn.closest(".check-row");
  const done = idea.status !== DONE;
  const status = done ? DONE : (idea.prevStatus || "planned");
  // Update the row right away so the strike-through animates, then save.
  row.classList.toggle("done", done);
  btn.setAttribute("aria-pressed", String(done));
  btn.setAttribute("aria-label", `${done ? "Mark not done" : "Mark done"}: ${idea.title}`);
  row.querySelector(".state").textContent = ideaStateLabel(status);
  try {
    const { prevStatus, ...rest } = idea;
    await saveIdea({ ...rest, status }, true);
    const saved = state.ideas.find((x) => x.id === idea.id);
    if (saved && done) saved.prevStatus = idea.status;
  } catch (err) {
    row.classList.toggle("done", !done);
    btn.setAttribute("aria-pressed", String(!done));
    row.querySelector(".state").textContent = ideaStateLabel(idea.status);
    toast(`Couldn't save: ${err.message}`);
  }
}
const TYPE_MARK = { post: "✓", draft: "✎", idea: "✦" };

function renderCalendar() {
  const today = todayIn(TZ);
  if (!state.cal) { const [y, m] = today.split("-").map(Number); state.cal = { y, m: m - 1 }; }
  const { y, m } = state.cal;
  $("#cal-month").textContent = new Date(Date.UTC(y, m, 1)).toLocaleDateString("en-CA", { timeZone: "UTC", month: "long", year: "numeric" });
  const map = eventsByDay();
  $("#cal-grid").innerHTML = monthGrid(y, m).map(({ day, inMonth }) => {
    const list = map.get(day) || [];
    const shown = list.slice(0, 3);
    return `<div class="cell${inMonth ? "" : " out"}${day === today ? " today" : ""}${day < today ? " past" : ""}" data-day="${day}" tabindex="0" role="button" aria-label="${fmt(day, { weekday: "long", month: "long", day: "numeric" })}, ${list.length} item${list.length === 1 ? "" : "s"}">
      <span class="num">${Number(day.slice(8))}</span>
      <div class="chips">${shown.map((e) => `<span class="chip ${e.type}${e.type === "idea" && e.status === DONE ? " done" : ""}"${e.type === "idea" ? ` data-move="${esc(e.id)}" data-key="${esc(e.id)}"` : ""} title="${TYPE_LABEL[e.type]}: ${esc(e.title)}"><em aria-label="${TYPE_LABEL[e.type]}:">${TYPE_MARK[e.type]}</em>${esc(e.title)}</span>`).join("")}
      ${list.length > 3 ? `<span class="more">+${list.length - 3} more</span>` : ""}</div>
      <div class="dots" aria-hidden="true">${list.slice(0, 4).map((e) => `<i class="${e.type}">${TYPE_MARK[e.type]}</i>`).join("")}</div>
    </div>`;
  }).join("");

  const unscheduled = state.ideas.filter((i) => !i.due && i.status !== "posted");
  $("#unscheduled").innerHTML = unscheduled.length
    ? unscheduled.map((i) => `<button class="idea-pill" data-move="${esc(i.id)}" data-key="${esc(i.id)}" data-idea="${esc(i.id)}"><span class="grip" aria-hidden="true">⋮⋮</span><span>${esc(i.title)}</span><span class="tag">${esc(i.platform || "")}</span></button>`).join("")
    : `<p class="muted small">Every idea has a date. Nice planning.</p>`;
  const drafts = state.content.filter((e) => e.type === "draft").sort((a, b) => b.day.localeCompare(a.day));
  $("#drafts-list").innerHTML = drafts.length
    ? drafts.map((d) => `<button class="draft-row" data-draft="${esc(d.id)}"><b>${esc(d.title)}</b><span class="muted small">${fmt(d.day, { month: "short", day: "numeric" })} · <span class="${draftTodo(d) ? "attn-text" : ""}">${draftLabel(d)}</span></span></button>`).join("")
    : `<p class="muted small">No drafts waiting.</p>`;
  setupCalDrag();
}

// Drag an idea onto a day to schedule it, between days to move it, or back to "Unscheduled".
function setupCalDrag() {
  if (!window.MI) return;
  [$("#unscheduled"), ...document.querySelectorAll("#cal-grid .cell")].forEach((list) => MI.sortable(list, {
    items: "[data-move]", group: "cal", into: ".chips",
    onEnd: async (item, to) => {
      const idea = state.ideas.find((x) => x.id === item.dataset.move), day = to.dataset.day || null;
      if (!idea || day === (idea.due || null)) return renderCalendar();
      try {
        await saveIdea({ ...idea, due: day, status: day && idea.status === "idea" ? "planned" : idea.status }, true);
        toast(day ? `Scheduled for ${fmt(day, { weekday: "short", month: "short", day: "numeric" })}` : "Unscheduled");
      } catch (ex) { toast(ex.message); renderCalendar(); }
    },
  }));
}

function openDay(day) {
  const list = eventsByDay().get(day) || [];
  $("#day-title").textContent = fmt(day, { weekday: "long", month: "long", day: "numeric" });
  $("#day-items").innerHTML = list.length ? list.map((e) => {
    if (e.type === "post") return `<div class="day-item post"><span class="chip-tag post">Post</span><div><b>${esc(e.title)}</b>${e.verdict ? `<span class="muted small">Verdict: ${esc(e.verdict)}</span>` : ""}</div>
      <div class="day-actions"><a class="btn ghost sm" href="${esc(e.url)}" target="_blank" rel="noopener">Read</a><button class="btn ghost sm" data-short="${esc(e.title)}">Make it a Short</button></div></div>`;
    if (e.type === "draft") return `<div class="day-item draft"><span class="chip-tag draft">Draft</span><div><b>${esc(e.title)}</b><span class="muted small">${e.needsTake ? "Needs your take before it can go live" : "Ready to publish"}</span></div>
      <div class="day-actions"><a class="btn ghost sm" href="${esc(e.url)}" target="_blank" rel="noopener">Finish on GitHub</a></div></div>`;
    const done = e.status === DONE;
    return `<div class="day-item idea check-row${done ? " done" : ""}">
      <button class="check" type="button" data-check="${esc(e.id)}" aria-pressed="${done}" aria-label="${done ? "Mark not done" : "Mark done"}: ${esc(e.title)}">${CHECK_SVG}</button>
      <div><b><span class="strike">${esc(e.title)}</span></b><span class="muted small"><span class="chip-tag idea">Idea</span> ${esc(e.platform || "")} · <span class="state">${ideaStateLabel(e.status)}</span></span></div>
      <div class="day-actions"><button class="btn ghost sm" data-idea="${esc(e.id)}">Edit</button></div></div>`;
  }).join("") : `<p class="muted">Nothing planned yet.</p>`;
  $("#day-add").onclick = () => { $("#day-dialog").close(); openIdea(null, { due: day, status: "planned" }); };
  $("#day-dialog").showModal();
}

// ---------------------------------------------------------------------------
// Ideas board
// ---------------------------------------------------------------------------
function renderBoard() {
  const today = todayIn(TZ);
  $("#board").innerHTML = STAGES.map(([key, label]) => {
    const list = state.ideas.filter((i) => i.status === key).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
    return `<section class="col" data-stage="${key}">
      <header><h2>${label}</h2><span class="count">${list.length}</span></header>
      <div class="col-body">
        ${list.map((i) => `<button class="card" data-key="${esc(i.id)}" data-idea="${esc(i.id)}">
          <span class="tag">${esc(i.platform || "Idea")}</span>
          <b>${esc(i.title)}</b>
          ${i.notes ? `<span class="muted small clamp">${esc(i.notes)}</span>` : ""}
          ${i.due ? `<span class="due${i.due < today && key !== "posted" ? " late" : ""}">${relDay(i.due, today)}</span>` : ""}
        </button>`).join("")}
        <button class="add-card" data-new-idea data-stage-new="${key}">+ Add</button>
      </div>
    </section>`;
  }).join("");
  setupBoardDrag();
}

// Drag a card to another column: it lifts, the others slide out of the way, and it settles where you drop it.
function setupBoardDrag() {
  if (!window.MI) return;
  document.querySelectorAll("#board .col-body").forEach((list) => MI.sortable(list, {
    items: ".card", group: "board", last: ".add-card",
    onEnd: async (item, to) => {
      const stage = to.closest(".col")?.dataset.stage, idea = state.ideas.find((x) => x.id === item.dataset.idea);
      if (!idea || !stage) return;
      if (stage === idea.status) return;
      try { await saveIdea({ ...idea, status: stage }, true); toast(`Moved to ${STAGES.find((s) => s[0] === stage)[1]}`); }
      catch (ex) { toast(ex.message); renderBoard(); }
    },
  }));
}

// ---------------------------------------------------------------------------
// WebCreator: the freelance website business
// ---------------------------------------------------------------------------
const callHref = (phone) => `tel:${String(phone).replace(/[^\d+]/g, "")}`;
const mapsHref = (l) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([l.name, l.address || l.area].filter(Boolean).join(", "))}`;
const leadMeta = (l) => [l.business, l.area].filter(Boolean).map(esc).join(", ");
const shortDay = (day) => fmt(day, { month: "short", day: "numeric" });
// "today" / "tomorrow" in the middle of a sentence, but weekdays and dates keep their capitals.
const relIn = (day, today) => { const r = relDay(day, today); return /^(Today|Tomorrow|Yesterday)$/.test(r) ? r.toLowerCase() : r; };

// When a lead was last touched, or what's next, in a few words.
function leadWhen(l, today) {
  const a = leadAlert(l, today);
  if (a) return `<span class="lead-when ${a.level}">${esc(a.text)}</span>`;
  if (l.follow_up && !["live", "lost"].includes(l.stage)) return `<span class="lead-when">Follow up ${relIn(l.follow_up, today)}</span>`;
  if (l.last_contact) return `<span class="lead-when muted">Last contact ${relIn(l.last_contact, today)}</span>`;
  return `<span class="lead-when muted">${l.stage === "new" ? "Not contacted yet" : ""}</span>`;
}

// The "Log" menu: what happened when you reached out.
const logMenu = (id, label = "Log") => `<details class="lead-log"><summary class="btn sm">${label}</summary>
  <div class="lead-log-menu" role="menu">${LOG_ACTIONS.map(([k, t]) => `<button type="button" role="menuitem" data-log="${k}" data-lead-id="${esc(id)}">${esc(t)}</button>`).join("")}</div></details>`;

function leadRow(l, today) {
  const a = leadAlert(l, today), nx = nextLeadStage(l.stage);
  const act = ["new", "contacted", "talking"].includes(l.stage) ? logMenu(l.id, l.stage === "new" ? "Log contact" : "Log")
    : nx ? `<button class="btn sm ghost" type="button" data-lead-next="${esc(l.id)}">Mark ${esc(STAGE_NAME[nx].toLowerCase())}</button>` : "";
  return `<div class="lead-row${a ? " " + a.level : ""}" role="listitem" data-key="${esc(l.id)}">
    <button class="lead-open" type="button" data-lead="${esc(l.id)}">
      <span class="pri pri-${esc(l.priority || "next")}" title="${esc(PRIORITY_NAME[l.priority] || "")}"></span>
      <span class="lead-name"><b>${esc(l.name)}</b><span>${leadMeta(l)}${l.problem ? `<i class="lead-prob">${esc(l.problem)}</i>` : ""}</span></span>
      <span class="stage st-${esc(l.stage)}">${esc(STAGE_NAME[l.stage] || l.stage)}</span>
      ${leadWhen(l, today)}
    </button>
    <div class="lead-acts">${l.phone ? `<a class="btn sm ghost icon-only mi-xbtn" href="${callHref(l.phone)}" aria-label="Call ${esc(l.name)}" title="${esc(l.phone)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 3.5h3l1.5 4.2-2 1.3a11 11 0 0 0 5.9 5.9l1.3-2 4.2 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"/></svg><span class="mi-xl" aria-hidden="true"><span>Call</span></span></a>` : ""}${act}</div>
  </div>`;
}

function renderWebCreator() {
  const today = todayIn(TZ);
  const leads = state.leads, p = pipeline(leads), f = focus(leads, today, 5);
  $("#wc-setup").hidden = !state.wcSetupNeeded;
  if (state.view === "webcreator") {
    const dueN = f.due.filter((x) => x.a.level !== "quiet").length;
    $("#top-sub").innerHTML = leads.length
      ? `${dueN ? `<b>${dueN} follow-up${dueN === 1 ? "" : "s"} due</b>, ` : ""}${p.count.new} to contact, ${p.count.contacted + p.count.talking} in conversation, ${p.clients} client${p.clients === 1 ? "" : "s"}.`
      : "Your web design business: leads, clients and what's next.";
  }
  $("#wc-links").innerHTML = [["Open Brass Awning site", WC_SITE], ...WC_LINKS.slice(1)].map(([t, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)} ↗</a>`).join("");

  // Stage tabs
  const tabs = [["active", "Active", p.active], ...LEAD_STAGES.map(([k, t]) => [k, t, p.count[k]]), ["all", "All", leads.length]];
  $("#wc-tabs").innerHTML = tabs.map(([k, t, n]) => `<button type="button" class="wc-tab${k === "lost" || k === "all" ? " minor" : ""}" data-wc-tab="${k}" aria-pressed="${state.wcTab === k}">
    <span>${esc(t)}</span><b>${n}</b></button>`).join("")
    + `<span class="wc-money">${p.quoted ? `<span>${money(p.quoted)} quoted</span>` : ""}<span><b>${money(p.earned)}</b> earned</span></span>`;

  // Today
  const dueItems = f.due.slice(0, 6).map(({ l, a }) => `<li class="t-item ${a.level}">
      <button type="button" class="t-open" data-lead="${esc(l.id)}"><b>${esc(l.name)}</b><span>${esc(a.text)}${l.last_contact ? `, last contact ${esc(relIn(l.last_contact, today))}` : ""}</span></button>
      ${l.phone ? `<a class="btn sm ghost icon-only" href="${callHref(l.phone)}" aria-label="Call ${esc(l.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 3.5h3l1.5 4.2-2 1.3a11 11 0 0 0 5.9 5.9l1.3-2 4.2 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"/></svg></a>` : ""}
      ${logMenu(l.id)}</li>`);
  const nextItems = f.next.map((l) => `<li class="t-item">
      <button type="button" class="t-open" data-lead="${esc(l.id)}"><b>${esc(l.name)}</b><span>${leadMeta(l)}</span></button>
      ${l.phone ? `<a class="btn sm ghost icon-only" href="${callHref(l.phone)}" aria-label="Call ${esc(l.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 3.5h3l1.5 4.2-2 1.3a11 11 0 0 0 5.9 5.9l1.3-2 4.2 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"/></svg></a>` : ""}
      ${logMenu(l.id, "Log")}</li>`);
  const contactedToday = leads.filter((l) => l.last_contact === today).length;
  $("#wc-today").innerHTML = `<header class="t-head"><h2>Today</h2><span class="muted small">${contactedToday ? `${contactedToday} reached today` : new Date().toLocaleDateString("en-CA", { timeZone: TZ, weekday: "long", month: "short", day: "numeric" })}</span></header>
    ${dueItems.length ? `<h3 class="t-sub">Follow up</h3><ul class="t-list">${dueItems.join("")}</ul>` : ""}
    ${nextItems.length ? `<h3 class="t-sub">Reach out next</h3><ul class="t-list t-next">${nextItems.join("")}</ul>` : ""}
    ${!dueItems.length && !nextItems.length ? `<div class="empty-mini"><b>Nothing due.</b><span class="muted">Add a lead or set a follow-up date and it shows up here.</span></div>` : ""}`;

  // Clients + to-dos
  const clients = leads.filter((l) => l.stage === "building" || l.stage === "live").sort((a, b) => (a.stage === "building" ? 0 : 1) - (b.stage === "building" ? 0 : 1));
  const todos = state.ideas.filter((i) => isClientWork(i) && i.status !== "posted").sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
  $("#wc-clients").innerHTML = `<header class="t-head"><h2>Clients</h2><button class="linkish small" type="button" data-new-lead data-stage="building">+ Add client</button></header>
    ${clients.length ? `<ul class="c-list">${clients.map((l) => `<li><button type="button" class="c-item" data-lead="${esc(l.id)}">
      <span class="c-dot st-${esc(l.stage)}" aria-hidden="true"></span><span class="c-name"><b>${esc(l.name)}</b><span>${esc(STAGE_NAME[l.stage])}${l.follow_up && l.stage === "building" ? `, next ${esc(relIn(l.follow_up, today))}` : ""}</span></span>
      <span class="c-val">${Number(l.value) > 0 ? `${money(l.value)}${l.paid ? `<i class="paid">Paid</i>` : `<i>Unpaid</i>`}` : `<i>No price yet</i>`}</span></button></li>`).join("")}</ul>`
      : `<p class="muted small">Won clients show up here.</p>`}
    <header class="t-head t-head-2"><h3 class="t-sub">To-dos</h3><button class="linkish small" type="button" data-new-wc data-stage-new="planned">+ Add</button></header>
    ${todos.length ? `<ul class="c-list">${todos.map((i) => `<li><button type="button" class="c-item todo" data-idea="${esc(i.id)}"><span class="c-name"><b>${esc(i.title)}</b>${i.due ? `<span class="${i.due < today ? "late" : ""}">${esc(relDay(i.due, today))}</span>` : ""}</span></button></li>`).join("")}</ul>`
      : `<p class="muted small">No open to-dos.</p>`}`;

  // Numbers
  $("#wc-numbers").innerHTML = `<header class="t-head"><h2>Numbers</h2><button class="linkish small" type="button" data-wc-numbers>Update</button></header>
    <dl class="wc-nums">${WC_NUMBERS.map((n) => { const pts = series(state.rows, WC_SOURCE, n.metric), last = pts[pts.length - 1];
      return `<div><dt>${esc(n.label)}</dt><dd>${last ? (n.money ? money(last.value) : compact(last.value)) : "–"}</dd></div>`; }).join("")}</dl>`;
  const list = (title, items) => `<div><h3>${title}</h3><ul>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`;
  $("#wc-offer").innerHTML = list("The package", WC_OFFER.package) + list("Add-ons", WC_OFFER.addons);

  renderWcList();
}

function renderWcList() {
  const today = todayIn(TZ);
  const rows = filterLeads(state.leads, { stage: state.wcTab, q: state.wcQ, priority: state.wcPri }, today);
  const name = state.wcTab === "active" ? "Active leads" : state.wcTab === "all" ? "All leads and clients" : STAGE_NAME[state.wcTab];
  $("#wc-list-title").textContent = name;
  $("#wc-list-sub").textContent = `${rows.length} ${rows.length === 1 ? "business" : "businesses"}${state.wcQ || state.wcPri ? " match" : ""}`;
  const shown = rows.slice(0, state.wcShow);
  $("#wc-list").innerHTML = shown.length ? shown.map((l) => leadRow(l, today)).join("")
    : `<div class="empty-mini wc-empty"><b>${state.leads.length ? "No leads here." : "No leads yet."}</b><span class="muted">${state.wcQ ? "Try another search, or clear the filters." : "Add the businesses you want to pitch, one by one."}</span>
       <button class="btn primary sm" type="button" data-new-lead>Add lead</button></div>`;
  $("#wc-more").innerHTML = rows.length > shown.length ? `<button class="btn ghost sm" type="button" data-wc-more>Show ${Math.min(30, rows.length - shown.length)} more of ${rows.length - shown.length}</button>` : "";
}

$("#wc-q").addEventListener("input", (e) => { state.wcQ = e.target.value; state.wcShow = 30; renderWcList(); });
$("#wc-pri").addEventListener("change", (e) => { state.wcPri = e.target.value; state.wcShow = 30; window.MI ? MI.flip("#wc-list", renderWcList) : renderWcList(); });
document.addEventListener("keydown", (e) => {
  if (state.view !== "webcreator" || e.key !== "/" || /input|textarea|select/i.test(document.activeElement?.tagName || "") || document.querySelector("dialog[open]")) return;
  e.preventDefault(); $("#wc-q").focus();
});

async function saveLead(l, note) {
  const saved = await store.saveLead(l);
  const i = state.leads.findIndex((x) => x.id === saved.id);
  if (i >= 0) state.leads[i] = saved; else state.leads.push(saved);
  renderAll(); if (note) toast(note);
  return saved;
}
async function logLead(id, key) {
  const l = state.leads.find((x) => x.id === id); if (!l) return;
  const after = applyLog(l, todayIn(TZ), key);
  const label = LOG_ACTIONS.find(([k]) => k === key)?.[1] || "Logged";
  try { await saveLead(after, after.follow_up ? `${label}. Follow up ${relIn(after.follow_up, todayIn(TZ))}.` : `${l.name}: ${label.toLowerCase()}`); }
  catch (ex) { toast(`Couldn't save: ${ex.message}`); }
}
async function advanceLead(id) {
  const l = state.leads.find((x) => x.id === id); const nx = l && nextLeadStage(l.stage); if (!nx) return;
  const today = todayIn(TZ);
  try { await saveLead({ ...l, stage: nx, notes: logLine(l.notes, today, `Moved to ${STAGE_NAME[nx]}`) }, `${l.name}: ${STAGE_NAME[nx]}`); }
  catch (ex) { toast(`Couldn't save: ${ex.message}`); }
}

// Lead editor
let editingLead = null;
const opt = (pairs, v) => pairs.map(([k, t]) => `<option value="${esc(k)}"${k === v ? " selected" : ""}>${esc(t)}</option>`).join("");
$("#ld-stage").innerHTML = opt(LEAD_STAGES);
$("#ld-priority").innerHTML = opt(PRIORITIES);
$("#ld-problem").innerHTML = opt([["", "Not checked"], ...PROBLEMS.map((x) => [x, x])]);
function openLead(l, preset = {}) {
  editingLead = l || null;
  const v = { name: "", business: "", area: "", phone: "", email: "", website: "", address: "", stage: "new", priority: "next", problem: "", value: "", paid: false, follow_up: "", notes: "", ...(l || {}), ...preset };
  $("#lead-title").textContent = l ? l.name : v.stage === "building" ? "New client" : "New lead";
  for (const k of ["name", "business", "area", "phone", "email", "website", "address", "stage", "priority", "problem", "value", "follow_up", "notes"]) $(`#ld-${k}`).value = v[k] ?? "";
  $("#ld-paid").checked = !!v.paid; $("#ld-log").value = "";
  const today = todayIn(TZ);
  $("#lead-quick").innerHTML = l ? `<div class="lq-links">${l.phone ? `<a class="btn sm" href="${callHref(l.phone)}">Call ${esc(l.phone)}</a>` : ""}${l.email ? `<a class="btn sm ghost" href="mailto:${esc(l.email)}">Email</a>` : ""}
      ${l.website ? `<a class="btn sm ghost" href="${esc(l.website)}" target="_blank" rel="noopener">Their site ↗</a>` : ""}<a class="btn sm ghost" href="${mapsHref(l)}" target="_blank" rel="noopener">Map ↗</a></div>
      ${["live", "lost"].includes(l.stage) ? "" : `<div class="lq-log"><span class="muted small">What happened?</span>${LOG_ACTIONS.map(([k, t]) => `<button type="button" class="chip-btn" data-log="${k}" data-lead-id="${esc(l.id)}" data-close-after>${esc(t)}</button>`).join("")}</div>`}
      ${l.last_contact ? `<p class="muted small">Last contact ${esc(relIn(l.last_contact, today))}${relIn(l.last_contact, today) !== shortDay(l.last_contact) ? ` (${esc(shortDay(l.last_contact))})` : ""}.</p>` : ""}` : "";
  $("#lead-why").textContent = l?.why ? `Why this one: ${l.why}${l.reviews ? `, rated ${l.rating}` : ""}.` : "";
  $("#lead-delete").hidden = !l; $("#lead-delete").textContent = "Delete"; delete $("#lead-delete").dataset.armed;
  $("#lead-msg").textContent = "";
  $("#lead-dialog").showModal();
  if (!l) $("#ld-name").focus();
}
$("#lead-dialog").addEventListener("click", (e) => {
  const b = e.target.closest("[data-fu]"); if (!b) return;
  $("#ld-follow_up").value = b.dataset.fu === "" ? "" : plusDays(todayIn(TZ), Number(b.dataset.fu));
});
$("#lead-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#ld-name").value.trim();
  if (!name) { $("#lead-msg").textContent = "Add the business name."; return $("#ld-name").focus(); }
  const email = $("#ld-email").value.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $("#lead-msg").textContent = "That email doesn't look right."; return $("#ld-email").focus(); }
  let website = $("#ld-website").value.trim();
  if (website && !/^https?:\/\//i.test(website)) website = "https://" + website;
  const val = $("#ld-value").value.trim(), today = todayIn(TZ);
  const stage = $("#ld-stage").value, log = $("#ld-log").value.trim();
  let notes = $("#ld-notes").value.trim() || null;
  if (editingLead && stage !== editingLead.stage) notes = logLine(notes, today, `Moved to ${STAGE_NAME[stage]}`);
  if (log) notes = logLine(notes, today, log);
  const pick = (id) => $(id).value.trim() || null;
  const l = { ...(editingLead || { id: uid(), position: 1000 + state.leads.length }), name, business: pick("#ld-business"), area: pick("#ld-area"),
    phone: pick("#ld-phone"), email: email || null, website: website || null, address: pick("#ld-address"), stage, priority: $("#ld-priority").value,
    problem: $("#ld-problem").value || null, value: val === "" ? null : Math.max(0, Math.round(Number(val) || 0)), paid: $("#ld-paid").checked,
    follow_up: $("#ld-follow_up").value || null, notes, last_contact: log ? today : editingLead?.last_contact || null };
  try { await saveLead(l, editingLead ? "Saved" : `${name} added`); $("#lead-dialog").close(); } catch (ex) { $("#lead-msg").textContent = ex.message; }
});
$("#lead-delete").addEventListener("click", () => {
  const l = editingLead; if (!l) return;
  state.leads = state.leads.filter((x) => x.id !== l.id); $("#lead-dialog").close(); renderAll();
  undoable(`${l.name} deleted`, () => store.deleteLead(l.id), () => { state.leads.push(l); renderAll(); });
});

// Delete now, undo for 5 seconds. The real delete only runs if you don't press Undo.
function undoable(label, commit, restore) {
  const run = () => Promise.resolve().then(commit).catch((ex) => { toast(ex.message); restore(); });
  if (!window.MI) { toast(label); return run(); }
  MI.undo({ label, commit: run, onUndo: restore });
}

function openWcNumbers() {
  $("#wc-fields").innerHTML = WC_NUMBERS.map((n) => {
    const pts = series(state.rows, WC_SOURCE, n.metric), last = pts[pts.length - 1];
    return `<label class="ci" for="wc-${n.metric}"><span class="ci-name">${esc(n.label)}<span class="muted small">${last ? `Last: ${n.money ? money(last.value) : compact(last.value)} on ${fmt(last.day, { month: "short", day: "numeric" })}` : esc(n.hint)}</span></span>
      <input id="wc-${n.metric}" data-metric="${n.metric}" type="number" inputmode="numeric" min="0" step="1" placeholder="${last ? esc(String(last.value)) : "0"}"></label>`;
  }).join("");
  $("#wc-msg").textContent = "";
  $("#wc-dialog").showModal();
  $("#wc-fields input")?.focus();
}

$("#wc-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const day = todayIn(TZ), rows = [];
  for (const inp of $("#wc-fields").querySelectorAll("input")) {
    if (inp.value === "") continue;
    const v = Number(inp.value);
    if (!Number.isFinite(v) || v < 0) { $("#wc-msg").textContent = "Numbers only, please (no commas or letters)."; return inp.focus(); }
    rows.push({ day, source: WC_SOURCE, metric: inp.dataset.metric, value: Math.round(v) });
  }
  if (!rows.length) { $("#wc-msg").textContent = "Add at least one number."; return; }
  try {
    await store.saveMetrics(rows);
    const keys = new Set(rows.map((r) => `${r.day}|${r.source}|${r.metric}`));
    state.rows = [...state.rows.filter((r) => !keys.has(`${r.day}|${r.source}|${r.metric}`)), ...rows];
    $("#wc-dialog").close(); renderAll(); toast("Brass Awning numbers saved");
  } catch (ex) { $("#wc-msg").textContent = ex.message; }
});

// ---------------------------------------------------------------------------
// Needs you: drafts waiting on Dave + deals that need attention
// ---------------------------------------------------------------------------
const draftTodo = (d) => (d.todo ?? (d.needsTake ? 1 : 0));
const draftLabel = (d) => { const n = draftTodo(d); return n ? `${n} thing${n === 1 ? "" : "s"} to add` : "Ready to publish"; };
let editor = null, editorDemo = null;
function draftEditor() {
  if (!editor || editorDemo !== store.demo) {
    editorDemo = store.demo;
    editor = createDraftEditor({
      demo: store.demo, endpoint: `${(cfg.supabaseUrl || "").replace(/\/$/, "")}/functions/v1/blog-drafts`,
      getToken: () => store.token(), toast,
      onSaved: (d, left) => { const x = state.content.find((e) => e.id === d.id); if (x) { x.todo = left; x.needsTake = left > 0; } renderAll(); },
    });
  }
  return editor;
}

function renderNeedsYou(today) {
  const drafts = state.content.filter((e) => e.type === "draft").sort((a, b) => draftTodo(a) - draftTodo(b) || b.day.localeCompare(a.day));
  const deals = state.deals.map((d) => ({ d, a: dealAlert(d, today) })).filter((x) => x.a)
    .sort((x, y) => ["late", "soon", "quiet"].indexOf(x.a.level) - ["late", "soon", "quiet"].indexOf(y.a.level));
  // Today's coding lesson, until it's ticked off.
  const li = sessionAt(today), lesson = li === null ? null : session(li);
  const learn = lesson && !(state.learnDone || []).includes(today)
    ? [`<a class="ny-item" href="#learn"><span class="ny-ic learn" aria-hidden="true">{ }</span><span class="ny-text"><b>Learn: ${esc(lesson.phase.name)} · ${esc(lesson.title)}</b><span>${esc(lesson.task)}</span></span></a>`] : [];
  const leadsDue = state.leads.map((l) => ({ l, a: leadAlert(l, today) })).filter((x) => x.a && x.a.level !== "quiet");
  // This week's growth routine, until every weekly check is ticked.
  const rl = state.routineTicks ? routineLeft(state.routineTicks, today) : null;
  const routine = rl && rl.weekLeft
    ? [`<a class="ny-item" href="#routine"><span class="ny-ic learn" aria-hidden="true">↗</span><span class="ny-text"><b>Growth routine: ${rl.weekLeft} check${rl.weekLeft === 1 ? "" : "s"} left this week</b><span>Search Console, Bing, posts, Reddit and reporters</span></span></a>`] : [];
  const items = [
    ...routine,
    ...learn,
    ...leadsDue.map(({ l, a }) => `<button class="ny-item ${a.level === "late" ? "late" : "soon"}" data-lead="${esc(l.id)}"><span class="ny-ic lead" aria-hidden="true">W</span>
      <span class="ny-text"><b>${esc(l.name)}</b><span>Brass Awning: ${esc(a.text.toLowerCase())}</span></span></button>`),
    ...deals.map(({ d, a }) => `<button class="ny-item ${a.level}" data-deal="${esc(d.id)}"><span class="ny-ic deal" aria-hidden="true">$</span>
      <span class="ny-text"><b>${esc(d.brand)}${d.product ? ` · ${esc(d.product)}` : ""}</b><span>${esc(a.text)}</span></span></button>`),
    ...drafts.map((d) => `<button class="ny-item ${draftTodo(d) ? "" : "ready"}" data-draft="${esc(d.id)}"><span class="ny-ic draft" aria-hidden="true">${draftTodo(d) ? "✎" : "✓"}</span>
      <span class="ny-text"><b>${esc(d.title)}</b><span>${draftLabel(d)}</span></span></button>`),
  ];
  $("#needs-count").textContent = items.length ? String(items.length) : "";
  const SHOW = 5, open = state.needsAll || items.length <= SHOW + 1;
  $("#needs-you").innerHTML = items.length ? (open ? items : items.slice(0, SHOW)).join("")
      + (open ? "" : `<button class="linkish small ny-more" type="button" data-needs-all>Show ${items.length - SHOW} more</button>`)
    : `<div class="empty-mini"><b>Nothing needs you.</b><span class="muted">Drafts and brand follow-ups will show up here.</span></div>`;
  if (state.view === "overview") {
    const n = items.length, late = deals.filter((x) => x.a.level === "late").length + leadsDue.filter((x) => x.a.level === "late").length;
    $("#top-sub").innerHTML = n ? `<b>${n} ${n === 1 ? "thing is" : "things are"} waiting on you</b>${late ? `, ${late} overdue` : ""}.` : "You're all caught up.";
  }
}

// ---------------------------------------------------------------------------
// Weekly goals
// ---------------------------------------------------------------------------
function renderGoals(today) {
  const box = $("#goals");
  if (state.setupNeeded && !state.goals.length) { box.innerHTML = `<p class="muted small">Goals need a quick database update. See the README section "Deals and goals".</p>`; return; }
  const week = weekStart(today);
  const left = 6 - daysBetween(week, today);
  $("#goals-week").textContent = `Week of ${fmt(week, { month: "short", day: "numeric" })} · ${left === 0 ? "last day" : `${left} day${left === 1 ? "" : "s"} left`}`;
  if (!state.goals.length) { box.innerHTML = `<div class="empty-mini"><b>No goals yet.</b><button class="btn ghost sm" data-edit-goals>Set this week's goals</button></div>`; return; }
  const ctx = { today, rows: state.rows, content: state.content, ticks: state.ticks };
  const all = state.goals.map((g) => ({ g, p: goalProgress(g, ctx) }));
  const met = all.filter((x) => x.p.met).length;
  const share = all.reduce((n, x) => n + Math.min(1, x.p.pct || 0), 0) / all.length;
  box.innerHTML = `<div class="goal-gauge">${gauge(share, { label: "Week done" })}</div>` + all.map(({ g, p }) => `
    <div class="goal ${p.met ? "met" : ""}">
      <div class="goal-top"><b>${esc(g.title)}</b><span class="goal-num">${p.done == null ? "–" : compact(p.done)}<span class="muted">/${compact(p.target)}</span></span></div>
      <div class="goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${p.target}" aria-valuenow="${p.done ?? 0}" aria-label="${esc(g.title)}"><i style="width:${Math.round(p.pct * 100)}%"></i></div>
      ${g.kind === "manual" ? `<div class="goal-ticks"><button class="btn sm" data-tick="${esc(g.id)}" data-step="-1" aria-label="Minus one" ${p.done ? "" : "disabled"}>−1</button><button class="btn sm primary" data-tick="${esc(g.id)}" data-step="1">+1</button></div>`
        : `<span class="muted small">${p.done == null ? "Waiting for data" : "Counts itself"}</span>`}
    </div>`).join("") + `<p class="muted small goal-sum">${met === all.length ? "🎉 Every goal hit this week." : `${met} of ${all.length} done`}</p>`;
}

async function tickGoal(id, step) {
  const week = weekStart(todayIn(TZ));
  const cur = state.ticks.find((t) => t.goal_id === id && t.week === week);
  const t = { goal_id: id, week, count: Math.max(0, (cur?.count ?? 0) + step) };
  state.ticks = [...state.ticks.filter((x) => !(x.goal_id === id && x.week === week)), t];
  renderGoals(todayIn(TZ));
  try { await store.saveTick(t); } catch (ex) { toast(ex.message); }
}

let goalDraft = [];
function openGoals() {
  goalDraft = state.goals.map((g) => ({ ...g }));
  if (!goalDraft.length) goalDraft = DEFAULT_GOALS.map((g) => ({ ...g, id: uid(), _new: true }));
  drawGoalRows();
  $("#goals-msg").textContent = "";
  $("#goals-dialog").showModal();
}
function drawGoalRows() {
  $("#goal-rows").innerHTML = goalDraft.map((g, i) => `
    <div class="goal-row" data-row="${i}">
      <input aria-label="Goal" maxlength="80" value="${esc(g.title)}" data-f="title">
      <input aria-label="Target" type="number" min="1" max="100000" value="${esc(g.target)}" data-f="target">
      <select aria-label="How it's counted" data-f="kind">${Object.entries(GOAL_KINDS).map(([k, v]) => `<option value="${k}" ${g.kind === k ? "selected" : ""}>${v.label}</option>`).join("")}</select>
      <button class="icon-btn" type="button" data-rm="${i}" aria-label="Remove goal"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    </div>`).join("");
}
function readGoalRows() {
  document.querySelectorAll("#goal-rows .goal-row").forEach((row) => {
    const g = goalDraft[Number(row.dataset.row)];
    row.querySelectorAll("[data-f]").forEach((el) => { g[el.dataset.f] = el.dataset.f === "target" ? Number(el.value) : el.value; });
  });
}
$("#goal-rows").addEventListener("click", (e) => {
  const rm = e.target.closest("[data-rm]"); if (!rm) return;
  readGoalRows(); goalDraft.splice(Number(rm.dataset.rm), 1); drawGoalRows();
});
$("#goal-add").addEventListener("click", () => { readGoalRows(); goalDraft.push({ id: uid(), title: "", kind: "manual", target: 3, _new: true }); drawGoalRows(); document.querySelector("#goal-rows .goal-row:last-child input")?.focus(); });
$("#goals-form").addEventListener("submit", async (e) => {
  e.preventDefault(); readGoalRows();
  const list = goalDraft.filter((g) => g.title.trim()).map((g, i) => ({ id: g.id, title: g.title.trim().slice(0, 80), kind: g.kind, target: Math.max(1, Math.round(g.target) || 1), position: i }));
  if (list.some((g) => !GOAL_KINDS[g.kind])) return ($("#goals-msg").textContent = "Pick how each goal is counted.");
  try {
    const removed = state.goals.filter((g) => !list.some((x) => x.id === g.id));
    for (const g of removed) await store.deleteGoal(g.id);
    state.goals = (await store.saveGoals(list)).sort((a, b) => a.position - b.position);
    $("#goals-dialog").close(); renderAll(); toast("Goals saved");
  } catch (ex) { $("#goals-msg").textContent = ex.message; }
});

// ---------------------------------------------------------------------------
// Brand deals
// ---------------------------------------------------------------------------
const KIND_LABEL = Object.fromEntries(DEAL_KINDS);
const STAGE_LABEL = Object.fromEntries([...DEAL_STAGES, [CLOSED, "Closed"]]);
function brandTile(name) {
  let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `<span class="brand-tile" style="--h:${h}" aria-hidden="true">${esc(String(name).trim().charAt(0).toUpperCase() || "?")}</span>`;
}
function renderDeals() {
  const today = todayIn(TZ);
  const t = dealTotals(state.deals, today);
  $("#deal-stats").innerHTML = [
    ["Active deals", String(t.active)], ["Agreed, not paid yet", money(t.agreed)], [`Paid in ${today.slice(0, 4)}`, money(t.paidThisYear)],
    ["Need attention", String(t.attention)],
  ].map(([k, v], i) => `<article class="kpi" style="--i:${i}"><div class="kpi-top"><span class="kpi-label">${k}</span></div><div class="kpi-num">${v}</div></article>`).join("");
  $("#deals-setup").hidden = !state.setupNeeded;
  const stages = state.showClosed ? [...DEAL_STAGES, [CLOSED, "Closed"]] : DEAL_STAGES;
  $("#deal-board").innerHTML = stages.map(([key, label]) => {
    const list = state.deals.filter((d) => d.stage === key).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
    return `<section class="col" data-deal-stage="${key}">
      <header><h2>${label}</h2><span class="count">${list.length}</span></header>
      <div class="col-body">
        ${list.map((d) => {
          const a = dealAlert(d, today), nx = nextStage(d.stage);
          return `<article class="card deal-card ${a ? a.level : ""}">
            <button class="deal-open" data-deal="${esc(d.id)}">
              <span class="deal-head">${brandTile(d.brand)}<b>${esc(d.brand)}</b>${Number(d.value) > 0 ? `<span class="deal-val">${money(d.value)}</span>` : ""}</span>
              ${d.product ? `<span class="small">${esc(d.product)}</span>` : ""}
              <span class="tag">${esc(KIND_LABEL[d.kind] || d.kind)}</span>
              ${a ? `<span class="deal-alert">${esc(a.text)}</span>` : d.due ? `<span class="due">${relDay(d.due, today)}</span>` : ""}
            </button>
            <div class="deal-actions">
              ${a?.level === "quiet" ? `<button class="btn sm" data-deal-contacted="${esc(d.id)}">Contacted today</button>` : ""}
              ${nx && key !== CLOSED ? `<button class="btn sm ghost" data-deal-next="${esc(d.id)}">→ ${esc(STAGE_LABEL[nx])}</button>` : ""}
            </div>
          </article>`;
        }).join("")}
        ${key === "talking" ? `<button class="add-card" data-new-deal>+ Add a brand</button>` : ""}
      </div>
    </section>`;
  }).join("");
  $("#deals-closed").textContent = state.showClosed ? "Hide closed" : `Show closed (${state.deals.filter((d) => d.stage === CLOSED).length})`;
}
$("#deals-closed").addEventListener("click", () => { state.showClosed = !state.showClosed; renderDeals(); });

async function saveDeal(d, note) {
  const saved = await store.saveDeal(d);
  const i = state.deals.findIndex((x) => x.id === saved.id);
  if (i >= 0) state.deals[i] = saved; else state.deals.push(saved);
  renderAll(); if (note) toast(note);
}
async function moveDeal(id) {
  const d = state.deals.find((x) => x.id === id); const nx = d && nextStage(d.stage); if (!nx) return;
  try { await saveDeal({ ...d, stage: nx, last_contact: todayIn(TZ) }, `${d.brand}: ${STAGE_LABEL[nx]}`); } catch (ex) { toast(ex.message); }
}
async function markContacted(id) {
  const d = state.deals.find((x) => x.id === id); if (!d) return;
  try { await saveDeal({ ...d, last_contact: todayIn(TZ) }, `Noted. Next nudge in a week.`); } catch (ex) { toast(ex.message); }
}

let editingDeal = null;
function openDeal(d) {
  editingDeal = d || null;
  const v = { brand: "", contact: "", email: "", product: "", kind: "review", stage: "talking", value: "", due: "", last_contact: todayIn(TZ), notes: "", ...(d || {}) };
  $("#deal-title").textContent = d ? d.brand : "New brand deal";
  for (const k of ["brand", "contact", "email", "product", "kind", "stage", "value", "due", "last_contact", "notes"]) $(`#dl-${k}`).value = v[k] ?? "";
  $("#deal-delete").hidden = !d; $("#deal-delete").textContent = "Delete"; delete $("#deal-delete").dataset.armed;
  $("#deal-msg").textContent = "";
  $("#deal-dialog").showModal();
  if (!d) $("#dl-brand").focus();
}
$("#dl-today").addEventListener("click", () => { $("#dl-last_contact").value = todayIn(TZ); });
$("#deal-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const brand = $("#dl-brand").value.trim();
  if (!brand) { $("#deal-msg").textContent = "Add the brand's name."; return $("#dl-brand").focus(); }
  const email = $("#dl-email").value.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { $("#deal-msg").textContent = "That email doesn't look right."; return $("#dl-email").focus(); }
  const val = $("#dl-value").value.trim();
  const d = { ...(editingDeal || { id: uid(), created_at: new Date().toISOString() }), brand, contact: $("#dl-contact").value.trim() || null, email: email || null,
    product: $("#dl-product").value.trim() || null, kind: $("#dl-kind").value, stage: $("#dl-stage").value,
    value: val === "" ? null : Math.max(0, Number(val) || 0), due: $("#dl-due").value || null, last_contact: $("#dl-last_contact").value || null,
    notes: $("#dl-notes").value.trim() || null };
  try { await saveDeal(d, "Deal saved"); $("#deal-dialog").close(); } catch (ex) { $("#deal-msg").textContent = ex.message; }
});
$("#deal-delete").addEventListener("click", () => {
  const d = editingDeal; if (!d) return;
  state.deals = state.deals.filter((x) => x.id !== d.id); $("#deal-dialog").close(); renderAll();
  undoable("Deal deleted", () => store.deleteDeal(d.id), () => { state.deals.push(d); renderAll(); });
});

// ---------------------------------------------------------------------------
// Dialogs: idea + check-in
// ---------------------------------------------------------------------------
let editingIdea = null;
const WC_PLATFORMS_NEW = new Set(["WebCreator", "Client"]);
function openIdea(idea, preset = {}) {
  editingIdea = idea;
  const v = { title: "", platform: "TikTok", status: "idea", due: "", notes: "", ...(idea || {}), ...preset };
  $("#idea-title").textContent = idea ? (isClientWork(idea) ? "Edit client" : "Edit idea") : (WC_PLATFORMS_NEW.has(v.platform) ? "New client" : "New idea");
  $("#i-title").value = v.title; $("#i-platform").value = v.platform || "Blog"; $("#i-status").value = v.status;
  $("#i-due").value = v.due || ""; $("#i-notes").value = v.notes || "";
  $("#idea-delete").hidden = !idea; $("#idea-delete").textContent = "Delete"; delete $("#idea-delete").dataset.armed;
  $("#idea-msg").textContent = "";
  $("#idea-dialog").showModal();
  if (!idea) $("#i-title").focus();
}

async function saveIdea(patch, quiet) {
  const idea = await store.saveIdea(patch);
  const i = state.ideas.findIndex((x) => x.id === idea.id);
  if (i >= 0) state.ideas[i] = idea; else state.ideas.push(idea);
  renderAll();
  if (!quiet) toast("Idea saved");
}

$("#idea-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = $("#i-title").value.trim();
  if (!title) { $("#idea-msg").textContent = "Give the idea a name."; return $("#i-title").focus(); }
  const patch = { ...(editingIdea || { id: uid() }), title, platform: $("#i-platform").value, status: $("#i-status").value, due: $("#i-due").value || null, notes: $("#i-notes").value.trim() || null };
  try { await saveIdea(patch); $("#idea-dialog").close(); } catch (ex) { $("#idea-msg").textContent = ex.message; }
});
$("#idea-delete").addEventListener("click", () => {
  const idea = editingIdea; if (!idea) return;
  state.ideas = state.ideas.filter((x) => x.id !== idea.id); $("#idea-dialog").close(); renderAll();
  undoable("Idea deleted", () => store.deleteIdea(idea.id), () => { state.ideas.push(idea); renderAll(); });
});

function openCheckin() {
  const today = todayIn(TZ);
  const fields = PLATFORMS.filter((p) => p.manual || !series(state.rows, p.id, p.metric, addDays(today, -3), today).length);
  $("#checkin-fields").innerHTML = fields.map((p) => {
    const pts = series(state.rows, p.id, p.metric);
    const last = pts[pts.length - 1];
    return `<label class="ci" for="ci-${p.id}">${logoTile(p)}
      <span class="ci-name">${p.name}<span class="muted small">${last ? `Last: ${compact(last.value)} on ${fmt(last.day, { month: "short", day: "numeric" })}` : "No numbers yet"}</span></span>
      <input id="ci-${p.id}" data-src="${p.id}" data-metric="${p.metric}" type="number" inputmode="numeric" min="0" step="1" placeholder="${p.unit}"></label>`;
  }).join("");
  const auto = PLATFORMS.filter((p) => !fields.includes(p)).map((p) => p.name);
  $("#checkin-auto").textContent = auto.length ? `${auto.join(" and ")} update automatically.` : "";
  $("#checkin-msg").textContent = "";
  $("#checkin").showModal();
  $("#checkin-fields input")?.focus();
}

$("#checkin-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const day = todayIn(TZ);
  const rows = [];
  for (const inp of $("#checkin-fields").querySelectorAll("input")) {
    if (inp.value === "") continue;
    const v = Number(inp.value);
    if (!Number.isFinite(v) || v < 0) { $("#checkin-msg").textContent = "Numbers only, please (no commas or letters)."; return inp.focus(); }
    rows.push({ day, source: inp.dataset.src, metric: inp.dataset.metric, value: Math.round(v) });
  }
  if (!rows.length) { $("#checkin-msg").textContent = "Add at least one number."; return; }
  try {
    await store.saveMetrics(rows);
    const keys = new Set(rows.map((r) => `${r.day}|${r.source}|${r.metric}`));
    state.rows = [...state.rows.filter((r) => !keys.has(`${r.day}|${r.source}|${r.metric}`)), ...rows];
    $("#checkin").close(); renderAll(); toast("Numbers saved. See you next week!");
  } catch (ex) { $("#checkin-msg").textContent = ex.message; }
});

for (const d of document.querySelectorAll("dialog")) d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-close]")) d.close(); });

// ---------------------------------------------------------------------------
// Global clicks, drag and drop, navigation
// ---------------------------------------------------------------------------
document.addEventListener("click", async (e) => {
  const t = e.target;
  if (t.closest("[data-open=checkin]")) return openCheckin();
  if (t.closest("[data-wc-numbers]")) return openWcNumbers();
  // WebCreator leads
  if (!t.closest(".lead-log")) document.querySelectorAll(".lead-log[open]").forEach((d) => { d.open = false; });
  if (!t.closest(".wc-menu")) document.querySelectorAll(".wc-menu[open]").forEach((d) => { d.open = false; });
  const lg = t.closest("[data-log]");
  if (lg) { lg.closest(".lead-log")?.removeAttribute("open"); if (lg.hasAttribute("data-close-after")) $("#lead-dialog").close(); return logLead(lg.dataset.leadId, lg.dataset.log); }
  const lnx = t.closest("[data-lead-next]");
  if (lnx) return advanceLead(lnx.dataset.leadNext);
  const ld = t.closest("[data-lead]");
  if (ld) { const l = state.leads.find((x) => x.id === ld.dataset.lead); if (l) return openLead(l); }
  const nl = t.closest("[data-new-lead]");
  if (nl) return openLead(null, nl.dataset.stage ? { stage: nl.dataset.stage, priority: "start" } : {});
  const wt = t.closest("[data-wc-tab]");
  if (wt) { state.wcTab = wt.dataset.wcTab; state.wcShow = 30; lsSet("tbd-wc-tab", state.wcTab); return window.MI ? MI.flip("#wc-list", renderWebCreator) : renderWebCreator(); }
  if (t.closest("[data-wc-more]")) { state.wcShow += 30; return renderWcList(); }
  const nw = t.closest("[data-new-wc]");
  if (nw) return openIdea(null, { platform: "Client", status: nw.dataset.stageNew || "planned" });
  const ni = t.closest("[data-new-idea]");
  if (ni) return openIdea(null, ni.dataset.stageNew ? { status: ni.dataset.stageNew } : {});
  const ck = t.closest("[data-check]");
  if (ck) return toggleDone(ck);
  const ib = t.closest("[data-idea]");
  if (ib) { $("#day-dialog").open && $("#day-dialog").close(); return openIdea(state.ideas.find((x) => x.id === ib.dataset.idea)); }
  const sh = t.closest("[data-short]");
  if (sh) {
    $("#day-dialog").close();
    await saveIdea({ id: uid(), title: `Short: ${sh.dataset.short}`, platform: "TikTok", status: "idea", due: null, notes: "Turn the verdict into a 30-second worth it or waste video." }, true);
    return toast("Added to your ideas board");
  }
  const dr = t.closest("[data-draft]");
  if (dr) { const d = state.content.find((x) => x.id === dr.dataset.draft); if (d) { $("#day-dialog").open && $("#day-dialog").close(); return draftEditor().open(d); } }
  const nx = t.closest("[data-deal-next]");
  if (nx) return moveDeal(nx.dataset.dealNext);
  const ct = t.closest("[data-deal-contacted]");
  if (ct) return markContacted(ct.dataset.dealContacted);
  const dl = t.closest("[data-deal]");
  if (dl) return openDeal(state.deals.find((x) => x.id === dl.dataset.deal));
  if (t.closest("[data-new-deal]")) return openDeal(null);
  const tk = t.closest("[data-tick]");
  if (tk) return tickGoal(tk.dataset.tick, Number(tk.dataset.step));
  if (t.closest("[data-edit-goals]")) return openGoals();
  const cell = t.closest(".cell[data-day]");
  if (cell) return openDay(cell.dataset.day);
});
document.addEventListener("keydown", (e) => {
  const cell = e.target.closest?.(".cell[data-day]");
  if (cell && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openDay(cell.dataset.day); }
});

let dragId = null;
document.addEventListener("dragstart", (e) => {
  const el = e.target.closest?.("[data-drag]"); if (!el) return;
  dragId = el.dataset.drag; e.dataTransfer.setData("text/plain", dragId); e.dataTransfer.effectAllowed = "move"; el.classList.add("dragging");
});
document.addEventListener("dragend", (e) => { e.target.closest?.("[data-drag]")?.classList.remove("dragging"); document.querySelectorAll(".drop").forEach((x) => x.classList.remove("drop")); });
document.addEventListener("dragover", (e) => {
  const tgt = e.target.closest?.(".cell[data-day], .col[data-stage]");
  if (!tgt || !dragId) return;
  e.preventDefault(); document.querySelectorAll(".drop").forEach((x) => x !== tgt && x.classList.remove("drop")); tgt.classList.add("drop");
});
document.addEventListener("drop", async (e) => {
  const tgt = e.target.closest?.(".cell[data-day], .col[data-stage]");
  const idea = state.ideas.find((x) => x.id === dragId);
  dragId = null;
  if (!tgt || !idea) return;
  e.preventDefault(); tgt.classList.remove("drop");
  try {
    if (tgt.dataset.day) { await saveIdea({ ...idea, due: tgt.dataset.day, status: idea.status === "idea" ? "planned" : idea.status }, true); toast(`Scheduled for ${fmt(tgt.dataset.day, { weekday: "short", month: "short", day: "numeric" })}`); }
    else if (tgt.dataset.stage !== idea.status) { await saveIdea({ ...idea, status: tgt.dataset.stage }, true); toast(`Moved to ${(state.view === "webcreator" ? WC_STAGES : STAGES).find((s) => s[0] === tgt.dataset.stage)[1]}`); }
  } catch (ex) { toast(ex.message); }
});

$("#cal-prev").onclick = () => { const c = state.cal; state.cal = c.m ? { y: c.y, m: c.m - 1 } : { y: c.y - 1, m: 11 }; renderCalendar(); window.MI?.slide($("#cal-grid"), -1); };
$("#cal-next").onclick = () => { const c = state.cal; state.cal = c.m < 11 ? { y: c.y, m: c.m + 1 } : { y: c.y + 1, m: 0 }; renderCalendar(); window.MI?.slide($("#cal-grid"), 1); };
$("#cal-today").onclick = () => { state.cal = null; renderCalendar(); };

$("#range").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-days]"); if (!b) return;
  state.days = Number(b.dataset.days); lsSet("tbd-range", state.days);
  syncRange(); state.view === "search" ? renderSearch() : renderOverview();
});
function syncRange() { for (const b of $("#range").children) b.setAttribute("aria-checked", String(Number(b.dataset.days) === state.days)); }

// One line under each page title saying what the page is for
const SUBS = {
  carousel: "Paste a blog post link and get carousel slides for Instagram, TikTok and LinkedIn.",
  blog: "Answer the questions in each AI draft, add your photos, and publish to techbydave.com.",
  scripts: "Video scripts for Monday to Friday, plus one for every blog post that goes live.",
  search: "How people find techbydave.com on Google.",
  calendar: "Everything you've posted, drafted and planned. Drag an idea onto a day to schedule it.",
  ideas: "From a thought to a posted video. Drag a card to the next column as it moves along.",
  deals: "Every brand, from the first email to getting paid.",
  webcreator: "Your web design business: leads, clients and what's next.",
  notes: "Plans, scripts and DMs. Saves as you type.",
  learn: "Your 8-month plan, one small lesson at a time.",
  routine: "The checks that keep TechByDave found on Google, Bing and AI search, and trusted by readers.",
  ask: "Ask anything about your numbers, ideas and drafts.",
  mail: "Every inbox in one place. Read, reply and send.",
  post: "Write once, then post to every account at once or schedule it.",
};
const TITLES = { overview: null, search: "Google Search", calendar: "Content calendar", ideas: "Ideas board", deals: "Brand deals", webcreator: "Brass Awning", notes: "Notes", learn: "Learn to code", routine: "Growth routine", ask: "Dave AI", post: "Post to socials", carousel: "Carousel maker", blog: "Blog maker", scripts: "Scripts", mail: "Mail" };
function route() {
  const v = (location.hash || "#overview").slice(1);
  state.view = TITLES.hasOwnProperty(v) ? v : "overview";
  for (const k of Object.keys(TITLES)) $("#view-" + k).hidden = k !== state.view;
  document.querySelectorAll("[data-view]").forEach((a) => a.setAttribute("aria-current", a.dataset.view === state.view ? "page" : "false"));
  $("#page-title").textContent = TITLES[state.view] || greeting();
  document.body.classList.toggle("is-overview", state.view === "overview");
  document.body.classList.toggle("is-ask", state.view === "ask");
  if (state.view !== "overview") $("#top-sub").textContent = SUBS[state.view] || "";
  const more = $("#more-sheet"); if (more?.open) more.close();
  $("#range").hidden = !["overview", "search"].includes(state.view);
  renderAll();
}
// The sidebar opens (names and headings) or collapses to the icon rail, like Buffer's. Ctrl+[ toggles it.
function setSide(open, save = true) {
  document.documentElement.dataset.side = open ? "open" : "closed";
  const b = document.querySelector("[data-side-toggle]");
  if (b) { b.setAttribute("aria-expanded", String(open)); b.querySelector("span").textContent = open ? "Collapse" : "Open menu"; }
  if (save) lsSet("tbd-side", open ? "open" : "closed");
}
setSide((lsGet("tbd-side") ?? "open") === "open", false);
document.querySelector("[data-side-toggle]")?.addEventListener("click", () => setSide(document.documentElement.dataset.side !== "open"));
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "[" && !e.altKey) { e.preventDefault(); setSide(document.documentElement.dataset.side !== "open"); }
});

// The Brass look shows the menu as icons only, so each link and button gets its name as a tooltip.
document.querySelectorAll(".nav a, .side-foot > .btn").forEach((a) => { a.title = a.textContent.trim().replace(/\d+$/, "").trim(); });
document.querySelectorAll(".side-search").forEach((b) => { b.title = "Search (Ctrl K)"; });
// Pages cross-fade when you switch (skipped if you prefer less motion)
// Pages slide in from the side you're heading to: down the menu slides from the right, up from the left.
const NAV_ORDER = ["overview", "ask", "mail", "calendar", "ideas", "scripts", "blog", "post", "carousel", "notes", "search", "routine", "deals", "webcreator", "learn"];
window.addEventListener("hashchange", () => {
  const prev = state.view;
  route();
  const a = NAV_ORDER.indexOf(prev), b = NAV_ORDER.indexOf(state.view);
  if (window.MI && !$("#app").hidden && a !== b) MI.slide($("#view-" + state.view), b > a ? 1 : -1);
});
let resizeT; window.addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (state.view === "overview") renderOverview(); if (state.view === "search") renderSearch(); }, 150); });

function renderAll() {
  if ($("#app").hidden) return;
  if (state.view === "overview") renderOverview();
  if (state.view === "search") renderSearch();
  if (state.view === "calendar") renderCalendar();
  if (state.view === "ideas") renderBoard();
  if (state.view === "deals") renderDeals();
  if (state.view === "webcreator") renderWebCreator();
  if (state.view === "notes") renderNotes();
  if (state.view === "learn") renderLearn();
  if (state.view === "routine") renderRoutine();
  if (state.view === "ask") renderAsk();
  if (state.view === "post") renderPost();
  if (state.view === "carousel") renderCarousel();
  if (state.view === "blog") renderBlogMaker();
  if (state.view === "scripts") renderScripts();
  if (state.view === "mail") renderMail();
}

// ---------------------------------------------------------------------------
// Dave AI chat
// ---------------------------------------------------------------------------
let learnUi = null, learnDemo = null;
async function renderLearn() {
  if (!learnUi || learnDemo !== store.demo) {
    learnDemo = store.demo;
    learnUi = createLearn({ root: $("#learn-root"), store, toast, onChange: (days) => { state.learnDone = days; } });
  }
  try { await learnUi.load(todayIn(TZ)); }
  catch (err) { $("#learn-root").innerHTML = `<div class="panel"><p class="muted">${esc(err.message)}</p></div>`; learnUi = null; }
}

let routineUi = null, routineDemo = null;
async function renderRoutine() {
  if (!document.getElementById("rt-css")) { const st = document.createElement("style"); st.id = "rt-css"; st.textContent = ROUTINE_CSS; document.head.appendChild(st); }
  if (!routineUi || routineDemo !== store.demo) {
    routineDemo = store.demo;
    routineUi = createRoutine({ root: $("#routine-root"), store, toast, onChange: (t) => { state.routineTicks = t; } });
  }
  try { await routineUi.load(todayIn(TZ)); }
  catch (err) { $("#routine-root").innerHTML = `<div class="panel"><p class="muted">${esc(err.message)}</p></div>`; routineUi = null; }
}

let scriptsUi = null, scriptsDemo = null;
function renderScripts() {
  if (scriptsUi && scriptsDemo === store.demo) return;
  if (!document.getElementById("sc-css")) { const st = document.createElement("style"); st.id = "sc-css"; st.textContent = SCRIPTS_CSS; document.head.appendChild(st); }
  scriptsDemo = store.demo;
  scriptsUi = createScripts({ root: $("#scripts-root"), toast, demo: store.demo,
    endpoint: `${(cfg.supabaseUrl || "").replace(/\/$/, "")}/functions/v1/blog-drafts`, getToken: () => store.token() });
}
let blogUi = null, blogDemo = null;
function renderBlogMaker() {
  if (blogUi && blogDemo === store.demo) return;
  if (!document.getElementById("bm-css")) { const st = document.createElement("style"); st.id = "bm-css"; st.textContent = BLOGMAKER_CSS; document.head.appendChild(st); }
  blogDemo = store.demo;
  blogUi = createBlogMaker({ root: $("#blog-root"), toast, demo: store.demo,
    endpoint: `${(cfg.supabaseUrl || "").replace(/\/$/, "")}/functions/v1/blog-drafts`, getToken: () => store.token() });
}
let carouselUi = null;
function renderCarousel() {
  if (carouselUi) return;
  const base = (cfg.supabaseUrl || "").replace(/\/$/, ""), endpoint = `${base}/functions/v1/social-post`;
  const caller = (url) => async (action, body = {}) => {
    const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${await store.token()}`, "Content-Type": "application/json" }, body: JSON.stringify({ action, ...body }) });
    let data = {}; try { data = await res.json(); } catch { /* not JSON */ }
    if (res.status === 404 && !data.error) throw new Error("That posting function isn't deployed in Supabase yet.");
    if (!res.ok) throw new Error(data.error || `Something went wrong (${res.status}).`);
    return data;
  };
  const api = caller(endpoint), bufferApi = caller(`${base}/functions/v1/buffer-post`);
  carouselUi = createCarousel({ root: $("#carousel-root"), toast, demo: store.demo, api, bufferApi, supabaseUrl: base, anonKey: cfg.supabaseAnonKey, getToken: () => store.token() });
}

let notesUi = null, notesDemo = null;
function renderNotes() {
  if (notesUi && notesDemo === store.demo) return;
  notesDemo = store.demo;
  notesUi = createNotes({ root: $("#notes-root"), store, toast, uid });
}

let chat = null, chatDemo = null;
function chatContext() {
  const today = todayIn(TZ), from = addDays(today, -30);
  const lines = [`Today: ${today} (Toronto).`];
  for (const p of PLATFORMS) {
    const g = growth(state.rows, p.id, p.metric, from, today);
    if (g.now != null) lines.push(`- ${p.name}: ${g.now} ${p.unit}${g.change != null ? ` (${g.change >= 0 ? "+" : ""}${g.change} in 30 days)` : ""}${p.manual ? ", entered by hand" : ""}`);
  }
  const wc = WC_NUMBERS.map((n) => { const p = series(state.rows, WC_SOURCE, n.metric).pop(); return p ? `${n.label.toLowerCase()} ${p.value}` : null; }).filter(Boolean);
  const wp = pipeline(state.leads), wf = focus(state.leads, today, 3);
  const wcOpen = [
    ...state.leads.filter((l) => ["building", "live"].includes(l.stage)).map((l) => `client ${l.name} [${STAGE_NAME[l.stage]}${Number(l.value) > 0 ? `, ${l.value} CAD${l.paid ? " paid" : " unpaid"}` : ""}]`),
    state.leads.length ? `leads: ${wp.count.new} to contact, ${wp.count.contacted} reached out, ${wp.count.talking} talking, ${wp.count.lost} not interested` : "",
    wf.due.length ? `follow-ups due: ${wf.due.map((x) => `${x.l.name} (${x.a.text})`).join(", ")}` : "",
    ...state.ideas.filter((i) => isClientWork(i) && i.status !== "posted").map((i) => `to-do ${i.title}`),
  ].filter(Boolean);
  if (wc.length || wcOpen.length) lines.push(`- Brass Awning (his web design studio, formerly WebCreator, brassawning.com): ${[wc.join(", "), wcOpen.length ? `open client work: ${wcOpen.join("; ")}` : ""].filter(Boolean).join("; ")}`);
  const visits = sum(series(state.rows, "website", "visits", from, today));
  if (visits) lines.push(`- Website: ${visits} visits in the last 30 days`);
  const clicks = sum(series(state.rows, "search", "clicks", from, today)), impr = sum(series(state.rows, "search", "impressions", from, today));
  if (clicks || impr) lines.push(`- Google Search, last 30 days: ${clicks} clicks, ${impr} impressions`);
  const q = state.searchTop.filter((r) => r.kind === "query").slice(0, 8).map((r) => `"${r.item}" (${r.impressions} impr.)`);
  if (q.length) lines.push(`- Top searches finding the site: ${q.join(", ")}`);
  const ideas = state.ideas.filter((i) => i.stage !== "posted").slice(0, 10).map((i) => `${i.title} [${i.stage}]`);
  if (ideas.length) lines.push(`- Ideas board: ${ideas.join("; ")}`);
  const drafts = (state.content || []).filter((c) => c.type === "draft").slice(0, 8).map((c) => c.title);
  if (drafts.length) lines.push(`- Blog drafts waiting: ${drafts.join("; ")}`);
  return lines.join("\n");
}
function renderAsk() {
  if (chat && chatDemo === store.demo) return;
  chatDemo = store.demo;
  chat = createChat({
    root: $("#ask-root"), demo: store.demo,
    endpoint: `${(cfg.supabaseUrl || "").replace(/\/$/, "")}/functions/v1/ask-claude`,
    getToken: () => store.token(), getContext: chatContext, toast,
    db: store.demo ? localChatDb() : chatDb(store.db), onAction: afterAiAction,
  });
}
// Saved conversations live in Supabase (ai_chats / ai_messages).
function chatDb(db) {
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  return {
    async list() { return ok(await db.from("ai_chats").select("id,title,model,updated_at").order("updated_at", { ascending: false }).limit(200)); },
    async messages(id) { return ok(await db.from("ai_messages").select("role,content,files,actions,created_at").eq("chat_id", id).order("created_at")); },
    async create({ title, model }) { return ok(await db.from("ai_chats").insert({ title, model }).select("id,title,model,updated_at").single()); },
    async add(id, m) {
      ok(await db.from("ai_messages").insert({ chat_id: id, ...m }));
      ok(await db.from("ai_chats").update({ updated_at: new Date().toISOString() }).eq("id", id));
    },
    async rename(id, title) { ok(await db.from("ai_chats").update({ title }).eq("id", id)); },
    async remove(id) { ok(await db.from("ai_chats").delete().eq("id", id)); },
  };
}
// When the AI changes the calendar or notes, show the change everywhere right away.
let aiRefresh = null;
function afterAiAction(a) {
  if (a.kind === "note") notesUi = null;
  clearTimeout(aiRefresh);
  aiRefresh = setTimeout(async () => { try { state.ideas = await store.ideas(); renderAll(); } catch { /* next load picks it up */ } }, 400);
}

// ---------------------------------------------------------------------------
// Mail (Resend inboxes)
// ---------------------------------------------------------------------------
const mailEndpoint = () => `${(cfg.supabaseUrl || "").replace(/\/$/, "")}/functions/v1/mail`;
function setMailBadge(n) {
  document.querySelectorAll("[data-mail-badge]").forEach((b) => { b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n || ""); });
}
let mailUi = null, mailDemo = null, mailAt = 0;
function renderMail() {
  if (mailUi && mailDemo === store.demo) { if (Date.now() - mailAt > 30000) { mailAt = Date.now(); mailUi.refresh(); } return; }
  mailUi?.stop(); mailDemo = store.demo; mailAt = Date.now();
  mailUi = createMail({ root: $("#mail-root"), demo: store.demo, endpoint: mailEndpoint(), getToken: () => store.token(), toast, onUnread: setMailBadge });
}

// ---------------------------------------------------------------------------
// Post to socials
// ---------------------------------------------------------------------------
let poster = null, posterDemo = null;
function renderPost() {
  if (poster && posterDemo === store.demo) return;
  posterDemo = store.demo;
  const base = (cfg.supabaseUrl || "").replace(/\/$/, "");
  poster = createPoster({
    root: $("#post-root"), demo: store.demo, endpoint: `${base}/functions/v1/social-post`,
    supabaseUrl: base, anonKey: cfg.supabaseAnonKey, getToken: () => store.token(), toast,
  });
}

// ---------------------------------------------------------------------------
// Sign-in screen
// ---------------------------------------------------------------------------
let artRaf = null;
function loginArt() {
  const cv = $("#login-canvas"); const ctx = cv.getContext("2d");
  const dpr = Math.min(2, devicePixelRatio || 1);
  function size() { cv.width = cv.clientWidth * dpr; cv.height = cv.clientHeight * dpr; }
  size(); addEventListener("resize", size);
  const t0 = performance.now();
  function frame(now) {
    const t = (now - t0) / 1000, W = cv.width, H = cv.height;
    ctx.clearRect(0, 0, W, H);
    for (let k = 0; k < 6; k++) {
      ctx.beginPath();
      for (let x = 0; x <= W; x += 8 * dpr) {
        const y = H * (0.28 + k * 0.1) + Math.sin(x / (W / (2.2 + k * 0.3)) + t * (0.35 + k * 0.07) + k) * H * 0.035;
        x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.strokeStyle = `rgba(127,214,255,${0.05 + k * 0.025})`; ctx.lineWidth = 1.5 * dpr; ctx.stroke();
    }
    const bx = W * 0.78, by = H * 0.22, p = 1 + Math.sin(t * 2) * 0.06;
    const g = ctx.createRadialGradient(bx, by, 0, bx, by, 160 * dpr);
    g.addColorStop(0, "rgba(238,241,245,.35)"); g.addColorStop(1, "rgba(238,241,245,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.beginPath(); ctx.arc(bx, by, 16 * dpr * p, 0, 6.283); ctx.fillStyle = "#eef1f5"; ctx.fill();
    ctx.beginPath(); ctx.arc(bx, by, 30 * dpr * p, 0, 6.283); ctx.strokeStyle = "rgba(238,241,245,.35)"; ctx.lineWidth = 3 * dpr; ctx.stroke();
    if (!REDUCED && !$("#login").hidden) artRaf = requestAnimationFrame(frame);
  }
  cancelAnimationFrame(artRaf); artRaf = requestAnimationFrame(frame);
}

function showLogin(msg = "") {
  $("#boot").hidden = true; $("#app").hidden = true; $("#login").hidden = false;
  $("#login-form").hidden = false; $("#reset-form").hidden = true;
  $("#demo-cta").hidden = CONFIGURED;
  $("#login-msg").textContent = msg; $("#login-msg").className = "form-msg";
  loginArt();
}
function showReset() {
  showLogin(); $("#login-form").hidden = true; $("#reset-form").hidden = false; $("#new-password").focus();
}

$("#pw-toggle").addEventListener("click", (e) => {
  const on = $("#password").type === "password";
  $("#password").type = on ? "text" : "password";
  e.currentTarget.textContent = on ? "Hide" : "Show";
  e.currentTarget.setAttribute("aria-pressed", String(on));
});

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const msg = $("#login-msg"), btn = $("#login-btn");
  if (!CONFIGURED) { msg.textContent = "The dashboard isn't connected to its database yet. Use the sample data below for now."; return; }
  const email = $("#email").value.trim(), pw = $("#password").value;
  if (!email || !pw) { msg.textContent = "Enter your email and password."; return; }
  btn.disabled = true; btn.textContent = "Signing in…"; msg.textContent = "";
  try { await store.signIn(email, pw); await enter(); }
  catch (ex) { msg.textContent = /invalid/i.test(ex.message) ? "That email and password don't match. Try again or reset your password." : ex.message; }
  finally { btn.disabled = false; btn.textContent = "Sign in"; }
});

$("#forgot-btn").addEventListener("click", async () => {
  const msg = $("#login-msg"), email = $("#email").value.trim();
  if (!CONFIGURED) { msg.textContent = "Password reset works once the database is connected."; return; }
  if (!email) { msg.textContent = "Type your email above first, then tap Forgot password."; $("#email").focus(); return; }
  try { await store.resetPassword(email); msg.className = "form-msg ok"; msg.textContent = `If ${email} has an account, a reset link is on its way.`; }
  catch (ex) { msg.textContent = ex.message; }
});

$("#reset-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pw = $("#new-password").value;
  if (pw.length < 8) { $("#reset-msg").textContent = "Use at least 8 characters."; return; }
  try { await store.updatePassword(pw); history.replaceState(null, "", location.pathname); toast("Password updated"); await enter(); }
  catch (ex) { $("#reset-msg").textContent = ex.message; }
});

$("#demo-btn").addEventListener("click", async () => { store = new DemoStore(); await enter(); });

async function signOut() {
  if (store) await store.signOut();
  if (store?.demo) {
    if (CONFIGURED) { store = new LiveStore(); await store.init(); } else store = null;
  }
  if (FORCE_DEMO) history.replaceState(null, "", location.pathname);
  showLogin("You're signed out.");
}
$("#signout-btn").addEventListener("click", signOut);
$("#tab-signout").addEventListener("click", signOut);
// Mobile: every section lives in the More sheet
$("#tab-more").addEventListener("click", () => $("#more-sheet").showModal());
$("#more-close").addEventListener("click", () => $("#more-sheet").close());
$("#more-sheet").addEventListener("click", (e) => { if (e.target.closest("a[data-view]") || e.target === e.currentTarget) $("#more-sheet").close(); });
document.addEventListener("click", (e) => { if (e.target.closest("[data-needs-all]")) { state.needsAll = true; const go = () => renderNeedsYou(todayIn(TZ)); window.MI ? MI.grow($("#needs-you"), go) : go(); } });
document.addEventListener("click", (e) => { if (e.target.closest("[data-up-all]")) { state.upAll = true; renderUpNext(todayIn(TZ)); } });

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
async function enter() {
  state.user = await store.session();
  if (!state.user) return showLogin();
  if (!(await store.isAdmin())) { await store.signOut(); return showLogin("This account doesn't have access to the dashboard."); }
  $("#boot").hidden = false; $("#boot").textContent = "Loading your numbers…";
  const from = addDays(todayIn(TZ), -200);
  const [rows, ideas, searchTop, deals, goals, ticks, learnDone, leads, routineTicks] = await Promise.all([store.metrics(from), store.ideas(), store.searchTop(),
    store.deals(), store.goals(), store.ticks(weekStart(todayIn(TZ))), store.learnTicks().catch(() => []), store.leads().catch((e) => { console.warn("leads:", e.message); return []; }),
    store.routineTicks().catch(() => null)]);
  state.leads = leads;
  state.learnDone = learnDone;
  state.routineTicks = routineTicks;
  state.rows = rows; state.ideas = ideas; state.searchTop = searchTop; state.deals = deals; state.goals = goals; state.ticks = ticks;
  $("#who-email").textContent = state.user.email || "";
  $("#demo-note").hidden = !store.demo;
  $("#today-label").textContent = new Date().toLocaleDateString("en-CA", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" });
  $("#login").hidden = true; $("#boot").hidden = true; $("#app").hidden = false;
  cancelAnimationFrame(artRaf);
  syncRange(); route();
  // Unread mail count for the sidebar (quietly skipped if Mail isn't connected yet)
  fetchUnread({ demo: store.demo, endpoint: mailEndpoint(), getToken: () => store.token() }).then((n) => n != null && setMailBadge(n)).catch(() => {});
  // Blog drafts + posts load in the background from GitHub
  loadContent().then((c) => { state.content = c; state.contentNote = ""; renderAll(); })
    .catch(() => { state.content = store.demo ? demoContent : []; state.contentNote = store.demo ? "" : "Couldn't reach GitHub to load your drafts. Refresh to try again."; renderAll(); });
}

// Motion: sliding tab pills, rolling numbers, a soft glow on cards, magnetic main buttons (see micro.js).
window.MI?.init({ tabs: ".seg, #wc-tabs, #mail-inboxes", count: ".kpi-num", spot: ".kpi, .panel, #board .card", magnet: ".btn.primary:not(.block)" });

(async () => {
  try {
    if (FORCE_DEMO || !CONFIGURED) {
      store = FORCE_DEMO ? new DemoStore() : null;
      return FORCE_DEMO ? enter() : showLogin();
    }
    store = new LiveStore();
    await store.init();
    if (/type=recovery/.test(location.hash)) return showReset();
    const user = await store.session();
    return user ? enter() : showLogin();
  } catch (ex) {
    $("#boot").textContent = `Couldn't start the dashboard: ${ex.message}`;
  }
})();
