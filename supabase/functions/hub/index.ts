// Supabase Edge Function: hub  (powers the Dave HQ phone app at dashboard.techbydave.com/app/)
// One door for the app: mail from BOTH Resend accounts (TechByDave and Brass Awning), the content
// calendar (Zernio posts from both workspaces + TechByDave ideas with due dates) and website visits
// for techbydave.com and brassawning.com. Only signed-in dashboard admins (public.is_admin()) get in.
// Keys stay here: TechByDave uses the RESEND_API_KEY / ZERNIO_API_KEY secrets, Brass Awning uses the
// keys saved in its dashboard Settings (ba_keys), falling back to its own secrets.

const ORIGINS = (Deno.env.get("HUB_ORIGINS") ??
  "https://dashboard.techbydave.com,https://techbydave.github.io,https://dashboard.brassawning.com,http://localhost:8765").split(",").map((s) => s.trim());
const SB = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!, SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND = "https://api.resend.com", ZERNIO = "https://zernio.com/api/v1";
const FOLDERS = new Set(["inbox", "archive", "spam", "sent", "trash"]);
const MOVABLE = new Set(["inbox", "archive", "spam", "trash"]);
const INBOX_RE = /^[A-Za-z0-9._%@-]{1,254}$/, ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
type Acct = "tbd" | "ba";

class Bad extends Error { constructor(msg: string, public status = 400) { super(msg); } }
const cors = (req: Request) => {
  const o = req.headers.get("origin") ?? "";
  return { "Access-Control-Allow-Origin": ORIGINS.includes(o) ? o : ORIGINS[0], "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS", Vary: "Origin" };
};
const json = (b: unknown, s: number, h: Record<string, string>) => new Response(JSON.stringify(b), { status: s, headers: { ...h, "Content-Type": "application/json" } });
const rest = (path: string) => fetch(`${SB}/rest/v1/${path}`, { headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const textToHtml = (t: string) => `<div style="font-family:Inter,Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#111">${t.replace(/\r\n/g, "\n").split(/\n{2,}/)
  .map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, "<br>").replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u}</a>`)}</p>`).join("")}</div>`;
const str = (v: unknown, n: string, re: RegExp) => { if (typeof v !== "string" || !re.test(v)) throw new Bad(`Missing or invalid ${n}.`); return v; };
const addrs = (v: unknown, req: boolean) => {
  const l = (Array.isArray(v) ? v : String(v ?? "").split(/[,;\n]/)).map((s) => String(s).trim()).filter(Boolean);
  if (req && !l.length) throw new Bad("Add at least one address.");
  const bad = l.find((a) => !EMAIL_RE.test(a)); if (bad) throw new Bad(`"${bad}" doesn't look like an email address.`);
  return l.slice(0, 20);
};
const idem = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9:/_-]{8,200}$/.test(v) ? v : undefined);
const acct = (v: unknown): Acct => (v === "ba" ? "ba" : v === "tbd" ? "tbd" : (() => { throw new Bad("Pick an account."); })());

// ---------- keys ----------
let baKeys: Record<string, string> | null = null;
async function ba(name: string) {
  if (!baKeys) { baKeys = {}; const r = await rest("ba_keys?select=name,value"); if (r.ok) for (const k of await r.json()) baKeys[k.name] = k.value; }
  return baKeys[name] || "";
}
async function resendKey(a: Acct) { return a === "tbd" ? Deno.env.get("RESEND_API_KEY") || "" : (await ba("resend")) || Deno.env.get("RESEND_API_KEY") || ""; }
async function zernioKey(a: Acct) { return a === "tbd" ? Deno.env.get("ZERNIO_API_KEY") || "" : (await ba("zernio")) || Deno.env.get("BA_ZERNIO_API_KEY") || ""; }

// ---------- Resend (10 requests a second per account: space calls 120ms apart, retry 429s) ----------
let slot = 0;
async function resend(a: Acct, method: string, path: string, payload?: unknown, key?: string) {
  const k = await resendKey(a); if (!k) throw new Bad(`Mail for ${a === "ba" ? "Brass Awning" : "TechByDave"} isn't connected yet.`, 503);
  const headers: Record<string, string> = { Authorization: `Bearer ${k}` };
  if (payload !== undefined) headers["Content-Type"] = "application/json";
  if (key) headers["Idempotency-Key"] = key;
  let r: Response;
  for (let i = 0; ; i++) {
    const now = Date.now(), at = Math.max(now, slot); slot = at + 120; if (at > now) await sleep(at - now);
    r = await fetch(RESEND + path, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) });
    if (r.status !== 429 || i >= 3 || !(method === "GET" || method === "PATCH" || key)) break;
    await r.body?.cancel(); await sleep(700 + i * 400);
  }
  const t = await r.text(); let d: any = null; try { d = t ? JSON.parse(t) : null; } catch { d = { message: t }; }
  if (!r.ok) throw new Bad(r.status === 401 ? "Resend refused the key (it needs full access)." : r.status === 429 ? "Mail is busy. Try again in a few seconds." : (d?.message || `Resend error ${r.status}`), r.status === 404 ? 404 : 502);
  return d;
}

async function inboxes() {
  const [tk, bk] = [await resendKey("tbd"), await resendKey("ba")];
  const out: any[] = [], seen = new Set<string>();
  const add = (a: Acct, list: any[]) => {
    for (const i of list) {
      if (seen.has(i.id)) continue; seen.add(i.id);
      const email = String(i.email_address || i.email || i.address || "");
      // Same key for both? Then sort the inboxes by their domain.
      const who: Acct = tk && tk === bk ? (/brassawning/i.test(email) ? "ba" : "tbd") : a;
      out.push({ ...i, account: who });
    }
  };
  const errors: Record<string, string> = {};
  for (const a of ["tbd", "ba"] as Acct[]) {
    if (a === "ba" && tk && tk === bk) continue;
    try { add(a, (await resend(a, "GET", "/inboxes?limit=100"))?.data ?? []); } catch (e) { errors[a] = e instanceof Error ? e.message : String(e); }
  }
  return { inboxes: out, errors };
}

async function mail(op: string, p: any) {
  if (op === "inboxes") return inboxes();
  const a = acct(p.account), ib = encodeURIComponent(str(p.inbox, "inbox", INBOX_RE));
  const id = (v: unknown, n: string) => encodeURIComponent(str(v, n, ID_RE));
  switch (op) {
    case "threads": {
      const folder = FOLDERS.has(p.folder) ? p.folder : "inbox";
      const q = new URLSearchParams({ folders: folder, limit: String(Math.min(Math.max(Number(p.limit) || 30, 1), 100)) });
      if (p.after) q.set("after", str(p.after, "page", ID_RE));
      const query = typeof p.query === "string" ? p.query.trim().slice(0, 200) : "";
      if (query) q.set("query", query);
      const r = await resend(a, "GET", `/inboxes/${ib}/threads${query ? "/search" : ""}?${q}`);
      return { threads: r?.data ?? [], has_more: !!r?.has_more };
    }
    case "thread": {
      const base = `/inboxes/${ib}/threads/${id(p.thread, "thread")}`;
      const list = await resend(a, "GET", `${base}/emails?limit=100`);
      const emails: any[] = [];
      for (const e of (list?.data ?? []).slice(-30)) emails.push(await resend(a, "GET", `${base}/emails/${encodeURIComponent(e.id)}`));
      return { emails };
    }
    case "update": {
      const patch: any = {};
      if (typeof p.read === "boolean") patch.read = p.read;
      if (typeof p.folder === "string") { if (!MOVABLE.has(p.folder)) throw new Bad("You can't move a thread there."); patch.folder = p.folder; }
      if (!Object.keys(patch).length) throw new Bad("Nothing to change.");
      await resend(a, "PATCH", `/inboxes/${ib}/threads/${id(p.thread, "thread")}`, patch); return { ok: true };
    }
    case "reply": {
      const text = String(p.text ?? "").slice(0, 100000); if (!text.trim()) throw new Bad("Write a message first.");
      const r = await resend(a, "POST", `/inboxes/${ib}/threads/${id(p.thread, "thread")}/emails/${id(p.email, "email")}/reply`, { text, html: textToHtml(text) }, idem(p.idem));
      return { ok: true, id: r?.id };
    }
    case "send": {
      const to = addrs(p.to, true), subject = String(p.subject ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 900), text = String(p.text ?? "").slice(0, 100000);
      if (!subject) throw new Bad("Add a subject."); if (!text.trim()) throw new Bad("Write a message first.");
      const k = idem(p.idem);
      const draft = await resend(a, "POST", `/inboxes/${ib}/drafts`, { to, subject, text, html: textToHtml(text) }, k ? `${k}/d` : undefined);
      const sent = await resend(a, "POST", `/inboxes/${ib}/drafts/${encodeURIComponent(str(draft?.id, "draft", ID_RE))}/send`, {}, k ? `${k}/s` : undefined);
      return { ok: true, id: sent?.id };
    }
  }
  throw new Bad("Unknown mail action.");
}

// ---------- calendar ----------
const torontoDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
async function zernioPosts(a: Acct, from: string, to: string) {
  const k = await zernioKey(a); if (!k) return [];
  const out: any[] = [];
  for (const status of ["scheduled", "published", "failed"]) {
    for (let page = 1; page <= 4; page++) {
      const q = new URLSearchParams({ status, dateFrom: from, dateTo: to, limit: "100", page: String(page) });
      const r = await fetch(`${ZERNIO}/posts?${q}`, { headers: { Authorization: `Bearer ${k}` } });
      if (!r.ok) { await r.body?.cancel(); break; }
      const d = await r.json(); const list = d?.posts ?? d?.data ?? [];
      out.push(...list);
      if (list.length < 100) break;
    }
  }
  return out;
}
async function calendar(p: any) {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(p.from) ? p.from : new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(p.to) ? p.to : new Date(Date.now() + 45 * 864e5).toISOString().slice(0, 10);
  const seen = new Set<string>(), events: any[] = [];
  const [tk, bk] = [await zernioKey("tbd"), await zernioKey("ba")];
  for (const a of ["tbd", "ba"] as Acct[]) {
    if (a === "ba" && bk === tk) continue;
    for (const post of await zernioPosts(a, from, to)) {
      if (!post?._id || seen.has(post._id) || !post.scheduledFor) continue; seen.add(post._id);
      const plats = (post.platforms ?? []).map((x: any) => ({ platform: x.platform, user: x.accountId?.username || "", story: x.platformSpecificData?.contentType === "story", url: x.platformPostUrl || "", status: x.status }));
      const users = plats.map((x: any) => String(x.user).toLowerCase()).join(" ");
      const media = (post.mediaItems ?? [])[0];
      events.push({
        id: post._id, kind: "post", at: post.scheduledFor, day: torontoDay(post.scheduledFor), status: post.status,
        brand: /brass/.test(users) ? "ba" : /techby|davis|dave/.test(users) ? "tbd" : (a === "ba" && bk !== tk ? "ba" : "tbd"),
        title: String(post.title || post.content || "").split("\n")[0].slice(0, 120) || (plats.some((x: any) => x.story) ? "Story" : "Post"),
        text: String(post.content || "").slice(0, 400), platforms: plats, thumb: media?.type === "image" ? media.url : media?.thumbnail || "", video: media?.type === "video" ? media.url : "",
      });
    }
  }
  const ir = await rest(`ideas?select=id,title,platform,status,due&due=gte.${from}&due=lte.${to}&order=due`);
  if (ir.ok) for (const i of await ir.json()) events.push({ id: `idea-${i.id}`, kind: "idea", day: i.due, at: `${i.due}T12:00:00`, brand: "tbd", title: i.title, status: i.status, platforms: i.platform ? [{ platform: i.platform }] : [] });
  events.sort((x, y) => String(x.at).localeCompare(String(y.at)));
  return { from, to, events };
}

// ---------- website visits ----------
async function visits(p: any) {
  const days = Math.min(Math.max(Number(p.days) || 30, 7), 120);
  const since = new Date(Date.now() - (days * 2) * 864e5);
  const sinceDay = since.toISOString().slice(0, 10);
  // TechByDave: daily totals already synced into metrics.
  const tbd: Record<string, { visits: number; views: number }> = {};
  const mr = await rest(`metrics?select=day,metric,value&source=eq.website&day=gte.${sinceDay}&order=day&limit=5000`);
  if (mr.ok) for (const r of await mr.json()) { const d = (tbd[r.day] ??= { visits: 0, views: 0 }); if (r.metric === "visits") d.visits += Number(r.value) || 0; else if (r.metric === "pageviews") d.views += Number(r.value) || 0; }
  // Brass Awning: one row per page view; a visit is a distinct session in a day.
  const ba: Record<string, { visits: number; views: number; s: Set<string> }> = {};
  const pages: Record<string, number> = {}, refs: Record<string, number> = {};
  const cut = new Date(Date.now() - days * 864e5).toISOString();
  for (let off = 0; off < 50000; off += 1000) {
    const r = await rest(`ba_visits?select=created_at,path,referrer,session_id&created_at=gte.${since.toISOString()}&order=created_at&offset=${off}&limit=1000`);
    if (!r.ok) break; const rows = await r.json();
    for (const v of rows) {
      const day = torontoDay(v.created_at); const d = (ba[day] ??= { visits: 0, views: 0, s: new Set() });
      d.views++; const sid = v.session_id || `${v.created_at}`; if (!d.s.has(sid)) { d.s.add(sid); d.visits++; }
      if (v.created_at >= cut) {
        pages[v.path || "/"] = (pages[v.path || "/"] || 0) + 1;
        let host = ""; try { host = v.referrer ? new URL(v.referrer).hostname.replace(/^www\./, "") : ""; } catch { /* not a URL */ }
        if (host && !/brassawning\.com$/.test(host)) refs[host] = (refs[host] || 0) + 1;
      }
    }
    if (rows.length < 1000) break;
  }
  const series = (m: Record<string, { visits: number; views: number }>) => {
    const out = [];
    for (let i = days * 2 - 1; i >= 0; i--) { const day = torontoDay(new Date(Date.now() - i * 864e5).toISOString()); out.push({ day, visits: m[day]?.visits || 0, views: m[day]?.views || 0 }); }
    return out;
  };
  const top = (o: Record<string, number>) => Object.entries(o).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([k, n]) => ({ k, n }));
  return { days, tbd: { site: "techbydave.com", series: series(tbd) }, ba: { site: "brassawning.com", series: series(ba), pages: top(pages), referrers: top(refs) } };
}

Deno.serve(async (req) => {
  const h = cors(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405, h);
  const chk = await fetch(`${SB}/rest/v1/rpc/is_admin`, { method: "POST", headers: { apikey: ANON, Authorization: req.headers.get("authorization") ?? "", "Content-Type": "application/json" }, body: "{}" });
  if (!chk.ok || (await chk.json().catch(() => null)) !== true) return json({ error: "Sign in first." }, 403, h);
  baKeys = null; // pick up keys changed in Brass Awning Settings
  let p: any; try { p = await req.json(); } catch { return json({ error: "Bad request." }, 400, h); }
  try {
    switch (p.area) {
      case "mail": return json(await mail(String(p.op || ""), p), 200, h);
      case "calendar": return json(await calendar(p), 200, h);
      case "visits": return json(await visits(p), 200, h);
      case "home": {
        const [m, v, c] = await Promise.allSettled([inboxes(), visits({ days: 30 }), calendar({})]);
        return json({
          inboxes: m.status === "fulfilled" ? m.value.inboxes : [], mailErrors: m.status === "fulfilled" ? m.value.errors : { all: String(m.reason) },
          visits: v.status === "fulfilled" ? v.value : null, calendar: c.status === "fulfilled" ? c.value : null,
        }, 200, h);
      }
    }
    throw new Bad("Unknown area.");
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Something went wrong." }, e instanceof Bad ? e.status : 500, h);
  }
});
