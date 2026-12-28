// Supabase Edge Function: buffer-post  (posts carousel slides to X through Buffer's free plan)
// X charges per post through its own API, but Buffer's free plan posts to X at no cost, so the
// dashboard sends X posts here. Buffer takes images by asset id, so each slide's public URL is first
// handed to Buffer's upload service, then the post is created with those ids.
//
// Secret (Supabase > Edge Functions > Secrets): BUFFER_API_KEY, made at publish.buffer.com/settings/api.
// Only signed-in dashboard admins (public.is_admin()) can call it. The key never reaches the browser.

const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ??
  "https://dashboard.techbydave.com,https://techbydave.github.io,http://localhost:8765").split(",").map((s) => s.trim());
const API = "https://api.buffer.com";
const UPLOADS = "https://uploads.buffer.com/uploads/url";
const X_MAX_IMAGES = 4;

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
class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function key() {
  const k = Deno.env.get("BUFFER_API_KEY");
  if (!k) throw new HttpError(500, "X posting isn't set up yet: add BUFFER_API_KEY in Supabase (Edge Functions > Secrets).");
  return k;
}

async function gql(query: string, variables: Record<string, unknown> = {}) {
  const res = await fetch(API, {
    method: "POST",
    headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new HttpError(502, "Buffer refused the API key. Make a new one at publish.buffer.com/settings/api and save it as BUFFER_API_KEY.");
  if (res.status === 429) throw new HttpError(429, "Buffer's free plan limit is used up for now. Try again later.");
  if (!res.ok || data.errors?.length) throw new HttpError(502, `Buffer: ${data.errors?.[0]?.message ?? `HTTP ${res.status}`}`);
  return data.data;
}

async function orgId(): Promise<string> {
  const fixed = Deno.env.get("BUFFER_ORG_ID");
  if (fixed) return fixed;
  const d = await gql(`query { account { organizations { id } } }`);
  const id = d?.account?.organizations?.[0]?.id;
  if (!id || !/^[a-f\d]{24}$/i.test(id)) throw new HttpError(502, "Buffer didn't return an organization.");
  return id;
}

async function xChannels() {
  const organizationId = await orgId();
  const d = await gql(`query { channels(input: { organizationId: ${JSON.stringify(organizationId)} }) { id name displayName service } }`);
  return { organizationId, channels: (d?.channels ?? []).filter((c: any) => c.service === "twitter") };
}

// Hands a public image URL to Buffer and waits until the asset is ready to attach.
async function uploadImage(url: string, organizationId: string, n: number) {
  const res = await fetch(UPLOADS, {
    method: "POST",
    headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json", Prefer: "wait=30" },
    body: JSON.stringify({ url, metadata: { filename: `slide-${n}.jpg`, organizationId } }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, `Buffer couldn't take slide ${n}: ${data?.message ?? data?.error ?? `HTTP ${res.status}`}`);
  let { id, status } = data;
  if (!id || !/^[\w-]{1,64}$/.test(String(id))) throw new HttpError(502, `Buffer couldn't take slide ${n}.`);
  for (let wait = 5000, total = 0; status && status !== "ready"; wait = Math.min(wait * 2, 20000)) {
    if (status === "failed" || total > 90000) throw new HttpError(502, `Buffer couldn't process slide ${n}.`);
    await sleep(wait); total += wait;
    const d = await gql(`query { assets(input: { organizationId: ${JSON.stringify(organizationId)}, ids: [${JSON.stringify(id)}] }) { edges { node { id status } } } }`);
    status = d?.assets?.edges?.[0]?.node?.status ?? status;
  }
  return id as string;
}

const POST_FIELDS = `id status dueAt sentAt externalLink error { message }`;
function summarize(p: any) {
  const map: Record<string, string> = { sent: "published", scheduled: "scheduled", error: "failed", sending: "publishing", draft: "pending", buffer: "scheduled" };
  return { id: p?.id ?? null, status: map[p?.status] ?? p?.status ?? "pending", url: p?.externalLink ?? null, error: p?.error?.message ?? null, scheduledFor: p?.dueAt ?? null };
}

export async function handle(req: Request): Promise<Response> {
  const h = cors(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405, h);

  const url = Deno.env.get("SUPABASE_URL")!, anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const check = await fetch(`${url}/rest/v1/rpc/is_admin`, {
    method: "POST", headers: { apikey: anon, Authorization: req.headers.get("authorization") ?? "", "Content-Type": "application/json" }, body: "{}",
  });
  if (!check.ok || (await check.json()) !== true) return json({ error: "Not allowed. Sign in to the dashboard first." }, 403, h);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Bad request." }, 400, h); }
  const id = (v: unknown) => { const s = String(v ?? ""); if (!/^[a-f\d]{24}$/i.test(s)) throw new HttpError(400, "Bad id."); return s; };

  try {
    switch (body.action) {
      case "accounts": {
        if (!Deno.env.get("BUFFER_API_KEY")) return json({ accounts: [], warning: "X posting isn't set up yet: add BUFFER_API_KEY in Supabase (Edge Functions > Secrets)." }, 200, h);
        const { channels } = await xChannels();
        return json({
          accounts: channels.map((c: any) => ({ id: c.id, platform: "twitter", username: c.name ?? c.displayName ?? "" })),
          warning: channels.length ? "" : "X isn't connected in Buffer yet. Connect @Techby_dave at publish.buffer.com.",
        }, 200, h);
      }
      case "publish": {
        const text = String(body.text ?? "").trim();
        if (!text) throw new HttpError(400, "Write the X text first.");
        const images: string[] = Array.isArray(body.images) ? body.images.map(String) : [];
        if (!images.length) throw new HttpError(400, "Pick at least one slide.");
        if (images.length > X_MAX_IMAGES) throw new HttpError(400, `X takes up to ${X_MAX_IMAGES} photos.`);
        if (images.some((u) => !/^https:\/\//.test(u))) throw new HttpError(400, "Bad image link.");
        const { organizationId, channels } = await xChannels();
        const channel = channels.find((c: any) => c.id === id(body.channelId));
        if (!channel) throw new HttpError(400, "That X account isn't connected in Buffer.");
        let dueAt: string | null = null;
        if (body.when) {
          const t = Date.parse(body.when);
          if (Number.isNaN(t) || t < Date.now() + 60_000) throw new HttpError(400, "Pick a time at least a minute from now, or post now.");
          dueAt = new Date(t).toISOString();
        }
        const ids: string[] = [];
        for (let i = 0; i < images.length; i++) ids.push(await uploadImage(images[i], organizationId, i + 1));
        const input: Record<string, unknown> = {
          channelId: channel.id, text, schedulingType: "automatic",
          mode: dueAt ? "customScheduled" : "shareNow",
          assets: ids.map((a) => ({ image: { id: a } })),
          ...(dueAt ? { dueAt } : {}),
        };
        const d = await gql(`mutation($input: CreatePostInput!) { createPost(input: $input) {
          ... on PostActionSuccess { post { ${POST_FIELDS} } }
          ... on MutationError { message } } }`, { input });
        const r = d?.createPost;
        if (!r?.post) throw new HttpError(502, `Buffer: ${r?.message ?? "the post wasn't created."}`);
        return json(summarize(r.post), 200, h);
      }
      case "status": {
        const d = await gql(`query($input: PostInput!) { post(input: $input) { ${POST_FIELDS} } }`, { input: { id: id(body.postId) } });
        return json(summarize(d?.post), 200, h);
      }
      default:
        return json({ error: "Unknown action." }, 400, h);
    }
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    return json({ error: err instanceof Error ? err.message : "Something went wrong." }, status, h);
  }
}

if (typeof Deno !== "undefined" && typeof Deno.serve === "function") Deno.serve(handle);
