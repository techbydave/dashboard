// Supabase Edge Function: ask-claude  (powers "Dave AI" in the dashboard)
// Chats with Claude (ANTHROPIC_API_KEY secret), Google Gemini (free tier, GEMINI_API_KEY secret) or
// Dave's own OmniRoute gateway (OMNIROUTE_URL + OMNIROUTE_API_KEY secrets; OpenAI-compatible, free models).
// Keys stay here on the server; the browser never sees them. Only signed-in dashboard admins
// (public.is_admin()) can use it.
//
// The AI can use tools: read and change the content calendar (ideas with a date), read and write
// notes, and look up brand deals. Tools run with Dave's own sign-in, so the database's own access
// rules apply. Claude can also search the web. Replies stream back as server-sent events:
//   content_block_delta (text), status (what it's doing), action (what it changed), error, message_stop.

const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ??
  "https://dashboard.techbydave.com,https://techbydave.github.io,http://localhost:8765").split(",").map((s) => s.trim());
// Dashboard model id -> provider + real model id. Gemini "latest" aliases follow Google's newest Flash models.
const MODELS: Record<string, { provider: "gemini" | "claude" | "openai"; id: string; fallback?: string }> = {
  "claude-opus-5-5": { provider: "claude", id: "claude-opus-5-5" },
  "claude-sonnet-5-5": { provider: "claude", id: "claude-sonnet-5-5" },
  "gemini-flash": { provider: "gemini", id: "gemini-flash-latest", fallback: "gemini-flash-lite-latest" },
  "gemini-flash-lite": { provider: "gemini", id: "gemini-flash-lite-latest" },
  // OmniRoute picks a model itself; OMNIROUTE_MODEL can name another route (e.g. auto/fast or provider/model).
  "omniroute": { provider: "openai", id: "auto" },
};
const DEFAULT_MODEL = "claude-opus-5-5";
const TZ = "America/Toronto";
const MAX_MESSAGES = 60;
const MAX_CHARS = 160_000;
const MAX_ROUNDS = 8;            // model <-> tools round trips per answer
// Pictures (screenshots, photos, video frames) the page attaches to user messages.
const MAX_IMAGES = 24, MAX_IMAGE_B64 = 2_000_000, MAX_TOTAL_B64 = 14_000_000;
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
type Img = { media_type: string; data: string };
type Msg = { role: string; content: string; images?: Img[] };

const SYSTEM = `You are Dave AI, Dave's personal assistant and right hand inside his private TechByDave dashboard.

About Dave and TechByDave:
- Dave (Davis) runs TechByDave (techbydave.com), a consumer-tech and gadget blog, rebranded from "Tech Treck". Based in Toronto.
- Angle: "Worth it or a waste?" honest buy / wait / skip verdicts, plus smarter buys on a budget, for readers anywhere.
- Channels: the blog, YouTube Shorts (@techby_dave), TikTok, Instagram, X and Pinterest (all techby_dave), and a weekly newsletter (TechByDave Weekly, Sundays).
- Money: Amazon Influencer storefront and affiliate links, Google AdSense (working toward approval), brand review units and deals.
- He also runs Brass Awning (brassawning.com, formerly WebCreator), his web design studio: websites, booking and dashboards for small businesses.
- Vision: grow an audience and one day fund a foundation that helps people in need.

How to think and answer:
- Be genuinely smart: work out what he actually needs, reason it through, check your facts and numbers, and catch mistakes before you answer. For anything non-trivial, think step by step before replying.
- Lead with the answer. Be direct, warm and specific, like a sharp friend who knows tech, content and the creator business. Short by default; go deep when the question deserves it.
- Be honest: if an idea is weak or a number looks bad, say so kindly and say what to do about it. Never invent numbers, quotes, prices or facts.
- Write in plain language. Use Markdown sparingly: short lists, bold for key points, tables only for real comparisons, code blocks for code or copy-paste text.

Your tools (use them; don't tell him to do things you can do yourself):
- You can see and change his dashboard: the content calendar, notes and brand deals. When he asks you to plan, schedule, add, move or save something, do it with the tools, then confirm briefly what you did (title and date).
- The content calendar is his ideas board: an item with a date shows on that day. Status: "idea" (no date yet), "planned" (has a date), "filming", "posted".
- Dates: today's date is given below. Turn "Thursday", "next week", "tomorrow" into real dates (YYYY-MM-DD) and use the next upcoming one. If a date is truly unclear, ask.
- Before changing or deleting something that already exists, look it up first so you have the right item. Only delete when he clearly asks.
- When he asks for a plan for several days, add each day's item to the calendar if he asked you to schedule it; otherwise show the plan and offer to add it.
- Notes are his notebook (scripts, DMs, plans). Save long useful outputs (scripts, plans, pitch emails) as a note when he asks to keep them.

When he attaches pictures:
- Screenshots: read them closely (numbers, text, settings, errors) and answer about what's actually shown.
- Videos arrive as still frames with their timestamps, without sound. Say so if sound matters. To help him make a video better, be specific and tied to timestamps: the hook in the first 2 seconds, on-screen text size and placement (keep clear of the bottom and right edges where TikTok, Reels and Shorts put their buttons), pacing and dead moments to cut, framing and lighting, the end card, and which frame would make the best cover. Give the 3 changes with the biggest payoff first.`;

// ---- Tools ------------------------------------------------------------------------------------
type ToolDef = { name: string; description: string; parameters: Record<string, unknown>; status: string };
const TOOLS: ToolDef[] = [
  {
    name: "get_calendar", status: "Checking your calendar…",
    description: "List content calendar items (ideas) with a date between from and to (inclusive), plus how many undated ideas exist. Use before changing items or to answer what's planned.",
    parameters: { type: "object", properties: {
      from: { type: "string", description: "Start date, YYYY-MM-DD" },
      to: { type: "string", description: "End date, YYYY-MM-DD" },
      include_undated: { type: "boolean", description: "Also list ideas that have no date yet" },
    }, required: ["from", "to"] },
  },
  {
    name: "add_to_calendar", status: "Adding to your calendar…",
    description: "Add an item to the content calendar on a day (or as an undated idea if date is omitted). Use one call per item.",
    parameters: { type: "object", properties: {
      title: { type: "string", description: "Short title, max 160 characters, e.g. 'Short: AirPods Pro 3 worth it or a waste?'" },
      date: { type: "string", description: "Day it's planned for, YYYY-MM-DD. Leave out for an undated idea." },
      platform: { type: "string", description: "Where it goes, e.g. TikTok, YouTube, Instagram, Blog, X, Pinterest, Newsletter" },
      notes: { type: "string", description: "Details: hook, script outline, links (max 2000 characters)" },
      status: { type: "string", enum: ["idea", "planned", "filming", "posted"] },
    }, required: ["title"] },
  },
  {
    name: "update_calendar_item", status: "Updating your calendar…",
    description: "Change an existing calendar item by id: move it to another date, rename it, change platform, notes or status. Set date to an empty string to unschedule it.",
    parameters: { type: "object", properties: {
      id: { type: "string" }, title: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD, or empty string to remove the date" },
      platform: { type: "string" }, notes: { type: "string" }, status: { type: "string", enum: ["idea", "planned", "filming", "posted"] },
    }, required: ["id"] },
  },
  {
    name: "delete_calendar_item", status: "Removing from your calendar…",
    description: "Delete a calendar item by id. Only when Dave clearly asks to delete or remove it.",
    parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "search_notes", status: "Looking through your notes…",
    description: "Find notes by words in the title or body. Empty query lists the most recent notes.",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: [] },
  },
  {
    name: "read_note", status: "Reading a note…",
    description: "Read the full text of one note by id.",
    parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "save_note", status: "Saving a note…",
    description: "Create a note, or update one by id. With append=true the text is added to the end of the existing note instead of replacing it. Body is Markdown.",
    parameters: { type: "object", properties: {
      id: { type: "string", description: "Leave out to create a new note" }, title: { type: "string" }, body: { type: "string" }, append: { type: "boolean" },
    }, required: ["body"] },
  },
  {
    name: "get_deals", status: "Checking your brand deals…",
    description: "List brand deals (review units, paid posts, sponsors) with stage, due date, last contact and notes. Optional query filters by brand or product.",
    parameters: { type: "object", properties: { query: { type: "string" }, include_closed: { type: "boolean" } }, required: [] },
  },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;
const clip = (s: unknown, n: number) => (typeof s === "string" ? s.slice(0, n) : undefined);
const prettyDay = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

type Action = { kind: string; label: string; detail?: string; view?: string };

function makeDb(url: string, anon: string, auth: string) {
  return async (method: string, path: string, body?: unknown) => {
    const r = await fetch(`${url}/rest/v1/${path}`, {
      method,
      headers: { apikey: anon, Authorization: auth, "Content-Type": "application/json", Prefer: "return=representation" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!r.ok) throw new Error(data?.message || `Database error ${r.status}`);
    return data;
  };
}

async function runTool(name: string, input: any, db: ReturnType<typeof makeDb>): Promise<{ result: unknown; action?: Action }> {
  input = input && typeof input === "object" ? input : {};
  switch (name) {
    case "get_calendar": {
      if (!DATE_RE.test(input.from) || !DATE_RE.test(input.to)) throw new Error("from and to must be YYYY-MM-DD dates");
      const items = await db("GET", `ideas?select=id,title,platform,status,due,notes&due=gte.${input.from}&due=lte.${input.to}&order=due.asc&limit=200`);
      const undated = await db("GET", `ideas?select=id,title,platform,status,notes&due=is.null&status=neq.posted&order=created_at.desc&limit=${input.include_undated ? 60 : 1}`);
      return { result: { items: items.map((i: any) => ({ ...i, notes: i.notes?.slice(0, 300) })), undated_ideas: input.include_undated ? undated : undefined,
        note: input.include_undated ? undefined : "Pass include_undated to list ideas without a date." } };
    }
    case "add_to_calendar": {
      const title = clip(input.title, 160)?.trim();
      if (!title) throw new Error("title is required");
      const due = DATE_RE.test(input.date ?? "") ? input.date : null;
      const status = ["idea", "planned", "filming", "posted"].includes(input.status) ? input.status : due ? "planned" : "idea";
      const [row] = await db("POST", "ideas", { title, due, status, platform: clip(input.platform, 30) || null, notes: clip(input.notes, 2000) || null });
      return { result: { added: row }, action: { kind: "calendar", label: due ? "Added to your calendar" : "Added to your ideas", detail: `${title}${due ? ` · ${prettyDay(due)}` : ""}`, view: due ? "calendar" : "ideas" } };
    }
    case "update_calendar_item": {
      if (!UUID_RE.test(input.id ?? "")) throw new Error("Unknown item id. Look it up with get_calendar first.");
      const patch: Record<string, unknown> = {};
      if (typeof input.title === "string" && input.title.trim()) patch.title = input.title.trim().slice(0, 160);
      if (typeof input.date === "string") patch.due = DATE_RE.test(input.date) ? input.date : null;
      if (typeof input.platform === "string") patch.platform = input.platform.slice(0, 30) || null;
      if (typeof input.notes === "string") patch.notes = input.notes.slice(0, 2000) || null;
      if (["idea", "planned", "filming", "posted"].includes(input.status)) patch.status = input.status;
      if (patch.due && !patch.status) patch.status = "planned";
      if (!Object.keys(patch).length) throw new Error("Nothing to change");
      const rows = await db("PATCH", `ideas?id=eq.${input.id}`, patch);
      if (!rows?.length) throw new Error("No calendar item with that id");
      const r = rows[0];
      return { result: { updated: r }, action: { kind: "calendar", label: "Updated your calendar", detail: `${r.title}${r.due ? ` · ${prettyDay(r.due)}` : " · no date"}`, view: r.due ? "calendar" : "ideas" } };
    }
    case "delete_calendar_item": {
      if (!UUID_RE.test(input.id ?? "")) throw new Error("Unknown item id");
      const rows = await db("DELETE", `ideas?id=eq.${input.id}`);
      if (!rows?.length) throw new Error("No calendar item with that id");
      return { result: { deleted: rows[0].title }, action: { kind: "delete", label: "Removed from your calendar", detail: rows[0].title, view: "calendar" } };
    }
    case "search_notes": {
      const q = clip(input.query, 80)?.trim().replace(/[%,()*]/g, " ");
      const filter = q ? `&or=(title.ilike.*${encodeURIComponent(q)}*,body.ilike.*${encodeURIComponent(q)}*)` : "";
      const rows = await db("GET", `notes?select=id,title,body,pinned,updated_at${filter}&order=updated_at.desc&limit=15`);
      return { result: rows.map((n: any) => ({ id: n.id, title: n.title || "(untitled)", pinned: n.pinned, updated_at: n.updated_at, preview: String(n.body).slice(0, 240) })) };
    }
    case "read_note": {
      if (!UUID_RE.test(input.id ?? "")) throw new Error("Unknown note id");
      const rows = await db("GET", `notes?select=id,title,body,updated_at&id=eq.${input.id}`);
      if (!rows?.length) throw new Error("No note with that id");
      return { result: { ...rows[0], body: String(rows[0].body).slice(0, 20_000) } };
    }
    case "save_note": {
      const body = typeof input.body === "string" ? input.body : "";
      if (!body.trim()) throw new Error("body is required");
      if (input.id) {
        if (!UUID_RE.test(input.id)) throw new Error("Unknown note id");
        const cur = (await db("GET", `notes?select=id,title,body&id=eq.${input.id}`))?.[0];
        if (!cur) throw new Error("No note with that id");
        const patch: Record<string, unknown> = { body: (input.append ? `${cur.body}\n\n${body}` : body).slice(0, 100_000), updated_at: new Date().toISOString() };
        if (typeof input.title === "string" && input.title.trim()) patch.title = input.title.trim().slice(0, 160);
        const [row] = await db("PATCH", `notes?id=eq.${input.id}`, patch);
        return { result: { saved: { id: row.id, title: row.title } }, action: { kind: "note", label: "Updated a note", detail: row.title || "(untitled)", view: "notes" } };
      }
      const title = (clip(input.title, 160) || body.split("\n")[0].replace(/^#+\s*/, "").slice(0, 80)).trim();
      const [row] = await db("POST", "notes", { title, body: body.slice(0, 100_000) });
      return { result: { saved: { id: row.id, title: row.title } }, action: { kind: "note", label: "Saved to your notes", detail: title, view: "notes" } };
    }
    case "get_deals": {
      const q = clip(input.query, 80)?.trim().replace(/[%,()*]/g, " ");
      const filter = (q ? `&or=(brand.ilike.*${encodeURIComponent(q)}*,product.ilike.*${encodeURIComponent(q)}*)` : "") + (input.include_closed ? "" : "&stage=neq.closed");
      const rows = await db("GET", `deals?select=id,brand,contact,email,product,kind,stage,value,due,last_contact,notes${filter}&order=updated_at.desc&limit=40`);
      return { result: rows.map((d: any) => ({ ...d, notes: d.notes?.slice(0, 400) })) };
    }
  }
  throw new Error(`Unknown tool ${name}`);
}

// ---- Request handling ----------------------------------------------------------------------------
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

  // 2. Validate what the page sent.
  let body: { messages?: unknown; model?: unknown; context?: unknown };
  try { body = await req.json(); } catch { return json({ error: "Bad request." }, 400, h); }
  const raw = Array.isArray(body.messages) ? body.messages.slice(-MAX_MESSAGES) : [];
  let imageCount = 0, imageBytes = 0, badImage = false;
  const messages: Msg[] = raw
    .filter((m: any) => (m?.role === "user" || m?.role === "assistant") && typeof m?.content === "string" && (m.content.trim() || Array.isArray(m.images)))
    .map((m: any) => {
      const out: Msg = { role: m.role, content: (m.content || "").slice(0, 30_000) };
      if (m.role === "user" && Array.isArray(m.images)) {
        const imgs = m.images.filter((i: any) => IMAGE_TYPES.has(i?.media_type) && typeof i?.data === "string" && /^[A-Za-z0-9+/=]+$/.test(i.data));
        if (imgs.length !== m.images.length || imgs.some((i: Img) => i.data.length > MAX_IMAGE_B64)) badImage = true;
        imageCount += imgs.length; imageBytes += imgs.reduce((n: number, i: Img) => n + i.data.length, 0);
        if (imgs.length) out.images = imgs.map((i: Img) => ({ media_type: i.media_type, data: i.data }));
        if (!out.content.trim()) out.content = "(see the attached pictures)";
      }
      return out;
    });
  if (badImage) return json({ error: "One of the pictures couldn't be read. Try a JPG or PNG." }, 400, h);
  if (imageCount > MAX_IMAGES || imageBytes > MAX_TOTAL_B64) return json({ error: "Too many pictures in this chat. Start a new chat and attach fewer files." }, 400, h);
  // Merge back-to-back messages from the same side (APIs want them to alternate).
  const merged: Msg[] = [];
  for (const m of messages) {
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) { last.content += "\n\n" + m.content; if (m.images) last.images = [...(last.images ?? []), ...m.images]; }
    else merged.push({ ...m });
  }
  while (merged.length && merged[0].role !== "user") merged.shift();
  if (!merged.length || merged[merged.length - 1].role !== "user") return json({ error: "Send a message first." }, 400, h);
  if (merged.reduce((n, m) => n + m.content.length, 0) > MAX_CHARS) return json({ error: "This chat is too long. Start a new one." }, 400, h);

  let choice = MODELS[String(body.model)] ?? MODELS[DEFAULT_MODEL];
  let notice = "";
  if (choice.provider === "claude" && !Deno.env.get("ANTHROPIC_API_KEY")) {
    choice = MODELS["gemini-flash"];
    notice = "Claude isn't connected yet (add ANTHROPIC_API_KEY in Supabase → Edge Functions → Secrets), so Gemini answered this one.";
  }
  if (choice.provider === "openai" && !(Deno.env.get("OMNIROUTE_URL") && Deno.env.get("OMNIROUTE_API_KEY"))) {
    choice = MODELS["gemini-flash"];
    notice = "OmniRoute isn't connected yet (add OMNIROUTE_URL and OMNIROUTE_API_KEY in Supabase → Edge Functions → Secrets), so Gemini answered this one.";
  }
  const context = typeof body.context === "string" ? body.context.slice(0, 10_000) : "";
  const now = new Date();
  const today = now.toLocaleDateString("en-CA", { timeZone: TZ });
  const todayLong = now.toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const clock = now.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
  const engine = choice.provider === "gemini" ? "Google Gemini" : choice.provider === "openai" ? (/openrouter/i.test(Deno.env.get("OMNIROUTE_URL") ?? "") ? "OpenRouter's free models" : "Dave's OmniRoute gateway (free models)") : `Anthropic's Claude (${choice.id})`;
  const system = `${SYSTEM}

Right now: ${todayLong} (${today}), ${clock} Toronto time.
- If asked what powers you: Dave AI is running on ${engine} right now.
${choice.provider === "claude" ? "- You can search the web for current facts (prices, launches, news, specs). Use it whenever the answer depends on recent information, and mention where facts came from." : "- You can't browse the web with this model. For current prices or news, say so and suggest switching to Claude in the model menu."}` +
    (context ? `\n\nHis dashboard right now (use when relevant):\n${context}` : "");

  const db = makeDb(url, anon, auth);
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(ctl) {
      let wroteText = false, lastChar = "\n", pendingBreak = false;
      const send = (event: string, obj: unknown) => ctl.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(obj)}\n\n`));
      const text = (t: string) => {
        if (!t) return;
        // Keep text from separate rounds (before and after a tool) in separate paragraphs.
        if (wroteText && pendingBreak && !lastChar.match(/\n/)) t = "\n\n" + t;
        pendingBreak = false; wroteText = true; lastChar = t.slice(-1);
        send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: t } });
      };
      const status = (s: string) => send("status", { type: "status", text: s });
      const tool = async (name: string, input: unknown) => {
        const def = TOOLS.find((t) => t.name === name);
        if (def) status(def.status);
        try {
          const { result, action } = await runTool(name, input, db);
          if (action) send("action", { type: "action", action });
          return { ok: true, content: JSON.stringify(result) };
        } catch (err) {
          return { ok: false, content: `Error: ${(err as Error).message}` };
        }
      };
      try {
        if (notice) send("status", { type: "status", text: notice, sticky: true });
        const io = { text, status, tool, breakRound: () => { pendingBreak = true; } };
        if (choice.provider === "claude") await runClaude(choice.id, system, merged, io);
        else if (choice.provider === "openai") await runOpenAI(Deno.env.get("OMNIROUTE_MODEL") || choice.id, system, merged, io);
        else await runGemini(choice, system, merged, io);
      } catch (err) {
        send("error", { type: "error", error: { message: (err as Error).message || "Something went wrong." } });
      }
      send("message_stop", { type: "message_stop" });
      ctl.close();
    },
  });
  return new Response(stream, { headers: { ...h, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
});

type Out = { text: (t: string) => void; status: (s: string) => void; tool: (name: string, input: unknown) => Promise<{ ok: boolean; content: string }>; breakRound: () => void };

// Reads a server-sent-events body and calls back with each JSON payload.
async function readSSE(body: ReadableStream<Uint8Array>, onData: (msg: any) => void) {
  const reader = body.getReader(), dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    const chunks = buf.split("\n\n"); buf = chunks.pop() ?? "";
    for (const c of chunks) {
      const data = c.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
      if (!data || data === "[DONE]") continue;
      let msg: any; try { msg = JSON.parse(data); } catch { continue; }
      onData(msg);
    }
  }
  const tail = buf.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
  if (tail) { try { onData(JSON.parse(tail)); } catch { /* ignore */ } }
}
const apiError = async (r: Response, who: string) => {
  const t = await r.text();
  let msg = t.slice(0, 300);
  try { msg = JSON.parse(t)?.error?.message ?? msg; } catch { /* keep raw */ }
  if (r.status === 429 && who === "Gemini") msg = "Gemini's free limit is used up for now. Wait a minute (or until tomorrow) and try again, or switch to Claude.";
  return new Error(`${who}: ${msg}`);
};

// ---- Claude: stream each round; run tools; repeat until it's done ----------------------------------
async function runClaude(model: string, system: string, msgs: Msg[], out: Out) {
  const key = Deno.env.get("ANTHROPIC_API_KEY")!;
  const own = TOOLS.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
  let tools: any[] = [...own, { type: "web_search_20250305", name: "web_search", max_uses: 5 }];
  const convo: any[] = msgs.map((m) => m.images?.length
    ? { role: m.role, content: [...m.images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.media_type, data: i.data } })), { type: "text", text: m.content }] }
    : { role: m.role, content: m.content });

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const ask = () => fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 8192, system, messages: convo, tools, stream: true }),
    });
    let r = await ask();
    if (r.status === 400 && tools.length > own.length) {
      // Web search may be switched off for the Anthropic account: carry on without it.
      const err = await apiError(r, "Claude API");
      if (!/web.?search/i.test(err.message)) throw err;
      tools = own; r = await ask();
    }
    if (!r.ok || !r.body) throw await apiError(r, "Claude API");
    const blocks: any[] = [];
    let stop = "";
    await readSSE(r.body, (m) => {
      if (m.type === "error") throw new Error(m.error?.message || "Claude ran into an error.");
      if (m.type === "content_block_start") {
        const b = { ...m.content_block };
        if (b.type === "tool_use" || b.type === "server_tool_use") b._json = "";
        if (b.type === "server_tool_use" && b.name === "web_search") out.status("Searching the web…");
        blocks[m.index] = b;
      } else if (m.type === "content_block_delta") {
        const b = blocks[m.index]; if (!b) return;
        if (m.delta.type === "text_delta") { b.text = (b.text ?? "") + m.delta.text; out.text(m.delta.text); }
        else if (m.delta.type === "input_json_delta") b._json += m.delta.partial_json;
      } else if (m.type === "content_block_stop") {
        const b = blocks[m.index];
        if (b && "_json" in b) { try { b.input = b._json ? JSON.parse(b._json) : {}; } catch { b.input = {}; } delete b._json; }
      } else if (m.type === "message_delta") stop = m.delta?.stop_reason ?? stop;
    });
    // What Claude said this round goes back in the conversation as is (citations dropped).
    const content = blocks.filter(Boolean).map((b) => (b.type === "text" ? { type: "text", text: b.text ?? "" } : b)).filter((b) => b.type !== "text" || b.text);
    if (stop === "pause_turn") { convo.push({ role: "assistant", content }); out.breakRound(); continue; }
    if (stop !== "tool_use") return;
    convo.push({ role: "assistant", content });
    const results = [];
    for (const b of content.filter((b: any) => b.type === "tool_use")) {
      const res = await out.tool(b.name, b.input);
      results.push({ type: "tool_result", tool_use_id: b.id, content: res.content, ...(res.ok ? {} : { is_error: true }) });
    }
    convo.push({ role: "user", content: results });
    out.breakRound();
  }
  out.text("\n\n(I stopped here because this took too many steps. Ask me to keep going.)");
}

// ---- Gemini: same loop with function calling --------------------------------------------------------
async function runGemini(choice: { id: string; fallback?: string }, system: string, msgs: Msg[], out: Out) {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("Gemini isn't set up: add GEMINI_API_KEY in Supabase (Edge Functions > Secrets).");
  const contents: any[] = msgs.map((m) => ({ role: m.role === "assistant" ? "model" : "user",
    parts: [...(m.images ?? []).map((i) => ({ inline_data: { mime_type: i.media_type, data: i.data } })), { text: m.content }] }));
  const params = (p: any) => (Array.isArray(p.required) && !p.required.length ? (({ required: _r, ...rest }) => rest)(p) : p);
  const tools = [{ functionDeclarations: TOOLS.map((t) => ({ name: t.name, description: t.description, parameters: params(t.parameters) })) }];
  let model = choice.id;

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const body = JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, tools, generationConfig: { maxOutputTokens: 8192 } });
    const call = (id: string, signal?: AbortSignal) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${id}:streamGenerateContent?alt=sse`, {
      method: "POST", headers: { "x-goog-api-key": key, "Content-Type": "application/json" }, body, signal });
    let r: Response;
    if (round === 0 && choice.fallback) {
      // A busy free model that hasn't answered in 20s falls back to the lighter one.
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 20_000);
      try { r = await call(model, ctl.signal); } catch { r = new Response(null, { status: 504 }); }
      clearTimeout(timer);
      if (!r.ok && [404, 429, 500, 503, 504].includes(r.status)) { model = choice.fallback; r = await call(model); }
    } else r = await call(model);
    if (!r.ok || !r.body) throw await apiError(r, "Gemini");

    const parts: any[] = [];
    await readSSE(r.body, (m) => {
      if (m.error) throw new Error(m.error.message ?? "Gemini error");
      for (const p of m.candidates?.[0]?.content?.parts ?? []) {
        parts.push(p);
        if (!p.thought && typeof p.text === "string") out.text(p.text);
      }
    });
    const calls = parts.filter((p) => p.functionCall);
    if (!calls.length) return;
    contents.push({ role: "model", parts });
    const responses = [];
    for (const p of calls) {
      const res = await out.tool(p.functionCall.name, p.functionCall.args);
      responses.push({ functionResponse: { name: p.functionCall.name, response: res.ok ? { result: JSON.parse(res.content) } : { error: res.content } } });
    }
    contents.push({ role: "user", parts: responses });
    out.breakRound();
  }
  out.text("\n\n(I stopped here because this took too many steps. Ask me to keep going.)");
}

// ---- OmniRoute (or any OpenAI-compatible gateway): Chat Completions with tool calls ------------------
async function runOpenAI(model: string, system: string, msgs: Msg[], out: Out) {
  const base = Deno.env.get("OMNIROUTE_URL")!.replace(/\/+$/, "").replace(/\/v1$/, "");
  const key = Deno.env.get("OMNIROUTE_API_KEY")!;
  const tools = TOOLS.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
  const convo: any[] = [{ role: "system", content: system }, ...msgs.map((m) => m.images?.length
    ? { role: m.role, content: [...m.images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.media_type};base64,${i.data}` } })), { type: "text", text: m.content }] }
    : { role: m.role, content: m.content })];

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const r = await fetch(`${base}/v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages: convo, tools, stream: true, max_tokens: 8192 }),
    });
    if (!r.ok || !r.body) throw await apiError(r, "OmniRoute");
    let said = "", finish = "";
    const calls: { id: string; name: string; args: string }[] = [];
    await readSSE(r.body, (m) => {
      if (m.error) throw new Error(`OmniRoute: ${m.error.message ?? "error"}`);
      const c = m.choices?.[0]; if (!c) return;
      const d = c.delta ?? {};
      if (typeof d.content === "string" && d.content) { said += d.content; out.text(d.content); }
      for (const tc of d.tool_calls ?? []) {
        const i = tc.index ?? calls.length;
        calls[i] ??= { id: "", name: "", args: "" };
        if (tc.id) calls[i].id = tc.id;
        if (tc.function?.name) calls[i].name += tc.function.name;
        if (tc.function?.arguments) calls[i].args += tc.function.arguments;
      }
      if (c.finish_reason) finish = c.finish_reason;
    });
    const list = calls.filter((c) => c && c.name);
    if (!list.length || (finish && finish !== "tool_calls" && finish !== "function_call" && finish !== "stop")) return;
    list.forEach((c, i) => { if (!c.id) c.id = `call_${round}_${i}`; });
    convo.push({ role: "assistant", content: said || null, tool_calls: list.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: c.args || "{}" } })) });
    for (const c of list) {
      let input: unknown = {}; try { input = c.args ? JSON.parse(c.args) : {}; } catch { /* bad JSON: tool gets {} */ }
      const res = await out.tool(c.name, input);
      convo.push({ role: "tool", tool_call_id: c.id, content: res.content });
    }
    out.breakRound();
  }
  out.text("\n\n(I stopped here because this took too many steps. Ask me to keep going.)");
}
