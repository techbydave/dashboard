// WebCreator: Dave's freelance website business (webcreator.techbydave.com).
// Pure data and helpers (no DOM), so they can be unit tested.
// Client work is stored in the ideas table (platform "WebCreator" or "Client"),
// and the business numbers in the metrics table under source "webcreator",
// so this page needs no database changes.

export const WC_SOURCE = "webcreator";
export const WC_SITE = "https://webcreator.techbydave.com";

export const WC_LINKS = [
  ["Website", WC_SITE],
  ["Fiverr", "https://www.fiverr.com/techbydave"],
  ["Upwork", "https://www.upwork.com/nx/find-work/"],
  ["Instagram", "https://www.instagram.com/webcreator.dave/"],
  ["Buffer", "https://publish.buffer.com/"],
  ["GitHub repo", "https://github.com/techbydave/webcreator"],
  ["Search Console", "https://search.google.com/search-console"],
];

// Running totals you type in now and then; the page shows the latest value and the change over 30 days.
export const WC_NUMBERS = [
  { metric: "ig_followers", label: "Instagram followers", hint: "@webcreator.dave", money: false },
  { metric: "clients", label: "Clients so far", hint: "Paid projects, all time", money: false },
  { metric: "earned", label: "Earned so far", hint: "CAD, all time", money: true },
  { metric: "reviews", label: "Reviews", hint: "Fiverr + Upwork", money: false },
];

// Same four stages as the ideas board, named for client work.
export const WC_STAGES = [["idea", "Leads"], ["planned", "Booked"], ["filming", "Building"], ["posted", "Delivered"]];

export const WC_PLATFORMS = new Set(["WebCreator", "Client"]);
export const isClientWork = (idea) => WC_PLATFORMS.has(idea?.platform);

export const WC_OFFER = {
  package: ["Website redesign", "Dashboard: emails, appointments, website visits", "Google Business Profile + SEO", "Professional email", "Flyers and business cards"],
  addons: ["Instagram launch content kit", "Google review requests", "Appointment reminders", "AI assistant"],
};

// Group client work by stage, soonest due date first.
export function clientBoard(ideas) {
  const work = ideas.filter(isClientWork);
  return WC_STAGES.map(([key, label]) => ({
    key, label,
    items: work.filter((i) => i.status === key).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999")),
  }));
}

// ---------------------------------------------------------------------------
// Leads and clients (wc_leads table): one row per business, from first call to a live, paid site.
// ---------------------------------------------------------------------------
export const LEAD_STAGES = [
  ["new", "To contact"], ["contacted", "Reached out"], ["talking", "Talking"],
  ["building", "Building"], ["live", "Live"], ["lost", "Not interested"],
];
export const STAGE_NAME = Object.fromEntries(LEAD_STAGES);
export const PRIORITIES = [["start", "Start here"], ["next", "Next"], ["later", "Later"]];
export const PRIORITY_NAME = Object.fromEntries(PRIORITIES);
export const PROBLEMS = ["No website", "PDF or photo menu", "Outdated site", "Bad on phones", "Only delivery apps", "Good site: skip"];
export const FOLLOW_UP_AFTER = 3; // days after reaching out
export const QUIET_DAYS = 5;

const ORDER = Object.fromEntries(LEAD_STAGES.map(([k], i) => [k, i]));
const PRI = { start: 0, next: 1, later: 2 };
const CLOSED_STAGES = new Set(["live", "lost"]);
const dayMs = 86400000;
const diff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / dayMs); // days from a to b
export const plusDays = (day, n) => new Date(Date.parse(day) + n * dayMs).toISOString().slice(0, 10);

// The next stage a lead moves to with one tap (none after Live).
export function nextLeadStage(stage) {
  const flow = ["new", "contacted", "talking", "building", "live"];
  const i = flow.indexOf(stage);
  return i >= 0 && i < flow.length - 1 ? flow[i + 1] : null;
}

// What needs doing on a lead today: { level: "late" | "today" | "quiet", text } or null
export function leadAlert(l, today) {
  if (!l || CLOSED_STAGES.has(l.stage)) return null;
  if (l.follow_up) {
    const d = diff(today, l.follow_up);
    if (d < 0) return { level: "late", text: `Follow up: ${-d} day${d === -1 ? "" : "s"} late` };
    if (d === 0) return { level: "today", text: "Follow up today" };
    return null;
  }
  if ((l.stage === "contacted" || l.stage === "talking") && l.last_contact) {
    const q = diff(l.last_contact, today);
    if (q >= QUIET_DAYS) return { level: "quiet", text: `Quiet for ${q} days` };
  }
  return null;
}

// The "Today" panel: follow-ups due, who to call next, and work in progress.
export function focus(leads, today, callNext = 5) {
  const lvl = { late: 0, today: 1, quiet: 2 };
  const due = leads.map((l) => ({ l, a: leadAlert(l, today) })).filter((x) => x.a)
    .sort((x, y) => lvl[x.a.level] - lvl[y.a.level] || String(x.l.follow_up || "").localeCompare(String(y.l.follow_up || "")));
  const next = leads.filter((l) => l.stage === "new" && !l.follow_up)
    .sort((a, b) => (PRI[a.priority] ?? 1) - (PRI[b.priority] ?? 1) || (a.position ?? 1e9) - (b.position ?? 1e9))
    .slice(0, callNext);
  return { due, next };
}

// Counts for the stage tabs and the money line.
export function pipeline(leads) {
  const count = Object.fromEntries(LEAD_STAGES.map(([k]) => [k, 0]));
  for (const l of leads) if (l.stage in count) count[l.stage] += 1;
  const val = (l) => Number(l.value) || 0;
  return {
    count,
    active: leads.length - count.lost - count.live,
    clients: count.building + count.live,
    quoted: leads.filter((l) => ["talking", "building"].includes(l.stage) || (l.stage === "live" && !l.paid)).reduce((s, l) => s + val(l), 0),
    earned: leads.filter((l) => l.paid).reduce((s, l) => s + val(l), 0),
  };
}

// Filter by tab ("active" = everything still in play, "all", or one stage), search text and priority.
export function filterLeads(leads, { stage = "active", q = "", priority = "" } = {}, today = "") {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = leads.filter((l) => {
    if (stage === "active" ? l.stage === "lost" || l.stage === "live" : stage !== "all" && l.stage !== stage) return false;
    if (priority && l.priority !== priority) return false;
    if (!words.length) return true;
    const hay = [l.name, l.business, l.area, l.phone, l.email, l.notes, l.problem].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  return sortLeads(list, today);
}

const stageRank = (l) => (l.stage === "lost" ? -1 : ORDER[l.stage] ?? 0);
// Due follow-ups first, then the furthest along, then priority, then the planned order.
export function sortLeads(list, today = "") {
  const dueRank = (l) => { const a = today && leadAlert(l, today); return a ? (a.level === "quiet" ? 1 : 0) : 2; };
  return [...list].sort((a, b) => dueRank(a) - dueRank(b)
    || (a.follow_up && b.follow_up ? a.follow_up.localeCompare(b.follow_up) : 0)
    || stageRank(b) - stageRank(a)
    || (PRI[a.priority] ?? 1) - (PRI[b.priority] ?? 1)
    || (a.position ?? 1e9) - (b.position ?? 1e9)
    || String(a.name).localeCompare(String(b.name)));
}

// Add a dated line to the top of a lead's notes: "Dec 17: Called, no answer".
export function logLine(notes, today, text) {
  const t = String(text || "").trim();
  if (!t) return notes || null;
  const label = new Date(today + "T12:00:00Z").toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${label}: ${t}${notes ? `\n${notes}` : ""}`.slice(0, 8000);
}

// One tap after calling or messaging: mark contacted, log it, and set the next follow-up.
export function reachedOut(l, today, what = "Reached out") {
  return { ...l, stage: l.stage === "new" ? "contacted" : l.stage, last_contact: today,
    follow_up: plusDays(today, FOLLOW_UP_AFTER), notes: logLine(l.notes, today, what) };
}

// What happened when you reached out. Each one logs a dated line, moves the stage on if needed
// and books the next follow-up (none for "Not interested").
export const LOG_ACTIONS = [
  ["no_answer", "Called, no answer", { days: 2 }],
  ["spoke", "Spoke to them", { stage: "talking", days: 3 }],
  ["messaged", "Messaged or emailed", { days: 3 }],
  ["visited", "Visited in person", { days: 3 }],
  ["audit", "Sent the free audit", { days: 3 }],
  ["booked", "Call booked", { stage: "talking", days: 2 }],
  ["lost", "Not interested", { stage: "lost", days: null }],
];
export function applyLog(l, today, key) {
  const a = LOG_ACTIONS.find(([k]) => k === key);
  if (!a) return l;
  const [, label, { stage, days }] = a;
  let next = l.stage === "new" ? "contacted" : l.stage;
  if (stage === "lost" || (stage && (ORDER[stage] ?? 0) > (ORDER[next] ?? 0))) next = stage;
  return { ...l, stage: next, last_contact: today, follow_up: days == null ? null : plusDays(today, days), notes: logLine(l.notes, today, label) };
}
