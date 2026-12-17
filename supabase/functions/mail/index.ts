// Supabase Edge Function: mail  (powers the Mail page in the dashboard)
// Reads and sends email through your Resend inboxes. The Resend API key (RESEND_API_KEY secret,
// a full access key) stays here on the server; the browser never sees it. Only signed-in dashboard
// admins (public.is_admin()) can use it. Every request names one action; anything else is refused.

const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ??
  "https://dashboard.techbydave.com,https://techbydave.github.io,http://localhost:8765").split(",").map((s) => s.trim());
const API = "https://api.resend.com";
const FOLDERS = new Set(["inbox", "archive", "spam", "sent", "trash"]);
const MOVABLE = new Set(["inbox", "archive", "spam", "trash"]);
const INBOX_RE = /^[A-Za-z0-9._%@-]{1,254}$/;      // inbox ID or inbox email address
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;               // thread, email and draft IDs
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const MAX_BODY = 100_000, MAX_RECIPIENTS = 20, MAX_THREAD_EMAILS = 40;

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (body: unknown, status: number, headers: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
class Bad extends Error { constructor(msg: string, public status = 400) { super(msg); } }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
// Plain text you typed -> simple HTML: paragraphs, line breaks and clickable links.
function textToHtml(text: string) {
  const paras = text.replace(/\r\n/g, "\n").split(/\n{2,}/).map((p) =>
    `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, "<br>").replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}">${u}</a>`)}</p>`);
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1a1a1a">${paras.join("")}</div>`;
}
const str = (v: unknown, name: string, re: RegExp) => {
  if (typeof v !== "string" || !re.test(v)) throw new Bad(`Missing or invalid ${name}.`);
  return v;
};
function body(v: unknown) {
  const t = typeof v === "string" ? v : "";
  if (!t.trim()) throw new Bad("Write a message first.");
  if (t.length > MAX_BODY) throw new Bad("That message is too long.");
  return t;
}
function addresses(v: unknown, name: string, required: boolean) {
  const list = (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;\n]/) : [])
    .map((s) => String(s).trim()).filter(Boolean);
  if (required && !list.length) throw new Bad(`Add at least one ${name} address.`);
  if (list.length > MAX_RECIPIENTS) throw new Bad(`Too many ${name} addresses (max ${MAX_RECIPIENTS}).`);
  const bad = list.find((a) => !EMAIL_RE.test(a));
  if (bad) throw new Bad(`"${bad}" doesn't look like an email address.`);
  return list;
}
const idem = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9:/_-]{8,200}$/.test(v) ? v : undefined);

Deno.serve(async (req) => {
  const h = cors(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405, h);

  // 1. Only dashboard admins.
  const auth = req.headers.get("authorization") ?? "";
  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const check = await fetch(`${url}/rest/v1/rpc/is_admin`, {
    method: "POST", headers: { apikey: anon, Authorization: auth, "Content-Type": "application/json" }, body: "{}",
  });
  if (!check.ok || (await check.json()) !== true) return json({ error: "Not allowed. Sign in to the dashboard first." }, 403, h);

  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return json({ error: "Mail isn't connected yet: add a RESEND_API_KEY secret (a full access key) to this Supabase project.", setup: true }, 503, h);

  // Resend allows 10 requests a second for the whole account, shared with everything else that uses
  // this key. So calls from one request start at least 150ms apart, and a "too many requests" answer
  // is retried after the wait Resend asks for, up to 3 times.
  let nextSlot = 0;
  async function paced() {
    const now = Date.now(), at = Math.max(now, nextSlot);
    nextSlot = at + 150;
    if (at > now) await sleep(at - now);
  }

  // Calls Resend and turns its errors into a readable message.
  async function resend(method: string, path: string, payload?: unknown, idemKey?: string) {
    const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
    if (payload !== undefined) headers["Content-Type"] = "application/json";
    if (idemKey) headers["Idempotency-Key"] = idemKey;
    let r: Response;
    for (let attempt = 0; ; attempt++) {
      await paced();
      r = await fetch(API + path, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) });
      // Reads, read/folder changes, and sends that carry an idempotency key are safe to send again.
      const retryable = method === "GET" || method === "PATCH" || !!idemKey;
      if (r.status !== 429 || attempt >= 3 || !retryable) break;
      const wait = Number(r.headers.get("retry-after")) || Number(r.headers.get("ratelimit-reset")) || 1;
      await r.body?.cancel();
      await sleep(Math.min(Math.max(wait, 0.5), 5) * 1000 + attempt * 250);
    }
    const text = await r.text();
    let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = { message: text }; }
    if (!r.ok) {
      const msg = data?.message || data?.error || `Resend error ${r.status}`;
      if (r.status === 401) throw new Bad("Resend refused the API key. It needs to be a full access key.", 502);
      if (r.status === 429) throw new Bad("Mail is busy right now. Try again in a few seconds.", 429);
      throw new Bad(msg, r.status === 404 ? 404 : r.status === 429 ? 429 : 502);
    }
    return data;
  }
  const ib = (v: unknown) => encodeURIComponent(str(v, "inbox", INBOX_RE));
  const id = (v: unknown, name: string) => encodeURIComponent(str(v, name, ID_RE));

  let p: Record<string, unknown>;
  try { p = await req.json(); } catch { return json({ error: "Bad request." }, 400, h); }

  try {
    switch (p.action) {
      case "inboxes": {
        const r = await resend("GET", "/inboxes?limit=100");
        return json({ inboxes: r?.data ?? [] }, 200, h);
      }
      case "threads": {
        const folder = typeof p.folder === "string" && FOLDERS.has(p.folder) ? p.folder : "inbox";
        const q = new URLSearchParams({ folders: folder, limit: String(Math.min(Math.max(Number(p.limit) || 25, 1), 100)) });
        if (p.after) q.set("after", str(p.after, "page", ID_RE));
        if (p.unread === true) q.set("read", "false");
        const query = typeof p.query === "string" ? p.query.trim().slice(0, 200) : "";
        if (query) q.set("query", query);
        const r = await resend("GET", `/inboxes/${ib(p.inbox)}/threads${query ? "/search" : ""}?${q}`);
        return json({ threads: r?.data ?? [], has_more: !!r?.has_more }, 200, h);
      }
      case "thread": {
        const base = `/inboxes/${ib(p.inbox)}/threads/${id(p.thread, "thread")}`;
        const thread = await resend("GET", base);
        const list = await resend("GET", `${base}/emails?limit=100`);
        const ids: string[] = (list?.data ?? []).map((e: any) => e.id).slice(-MAX_THREAD_EMAILS);
        // Full emails (with bodies), oldest first, one after another so we stay under Resend's limit.
        const emails: any[] = [];
        for (const e of ids) emails.push(await resend("GET", `${base}/emails/${encodeURIComponent(e)}`));
        return json({ thread, emails }, 200, h);
      }
      case "update": {
        const patch: Record<string, unknown> = {};
        if (typeof p.read === "boolean") patch.read = p.read;
        if (typeof p.folder === "string") {
          if (!MOVABLE.has(p.folder)) throw new Bad("You can't move a thread there.");
          patch.folder = p.folder;
        }
        if (!Object.keys(patch).length) throw new Bad("Nothing to change.");
        await resend("PATCH", `/inboxes/${ib(p.inbox)}/threads/${id(p.thread, "thread")}`, patch);
        return json({ ok: true }, 200, h);
      }
      case "reply": {
        const text = body(p.text);
        const payload: Record<string, unknown> = { text, html: textToHtml(text) };
        const cc = addresses(p.cc, "Cc", false); if (cc.length) payload.cc = cc;
        if (p.reply_all === true) payload.reply_all = true;
        const r = await resend("POST", `/inboxes/${ib(p.inbox)}/threads/${id(p.thread, "thread")}/emails/${id(p.email, "email")}/reply`,
          payload, idem(p.idem));
        return json({ ok: true, id: r?.id }, 200, h);
      }
      case "forward": {
        const to = addresses(p.to, "To", true);
        const text = typeof p.text === "string" ? p.text.slice(0, MAX_BODY) : "";
        const payload: Record<string, unknown> = { to };
        if (text.trim()) { payload.text = text; payload.html = textToHtml(text); }
        const r = await resend("POST", `/inboxes/${ib(p.inbox)}/threads/${id(p.thread, "thread")}/emails/${id(p.email, "email")}/forward`,
          payload, idem(p.idem));
        return json({ ok: true, id: r?.id }, 200, h);
      }
      case "send": {
        // New email: save it as a draft in the inbox, then send the draft, so it starts a thread you can follow.
        const to = addresses(p.to, "To", true), cc = addresses(p.cc, "Cc", false);
        const subject = typeof p.subject === "string" ? p.subject.replace(/[\r\n]+/g, " ").trim().slice(0, 900) : "";
        if (!subject) throw new Bad("Add a subject.");
        const text = body(p.text);
        const inbox = ib(p.inbox), k = idem(p.idem);
        const draft = await resend("POST", `/inboxes/${inbox}/drafts`, { to, ...(cc.length ? { cc } : {}), subject, text, html: textToHtml(text) },
          k ? `${k}/draft` : undefined);
        const sent = await resend("POST", `/inboxes/${inbox}/drafts/${encodeURIComponent(str(draft?.id, "draft", ID_RE))}/send`, {},
          k ? `${k}/send` : undefined);
        return json({ ok: true, id: sent?.id }, 200, h);
      }
      default:
        throw new Bad("Unknown action.");
    }
  } catch (err) {
    const status = err instanceof Bad ? err.status : 500;
    return json({ error: err instanceof Error ? err.message : "Something went wrong." }, status, h);
  }
});
