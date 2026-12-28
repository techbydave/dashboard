// Video editor engine: everything except the page itself.
//  - audio: decode the video's sound, measure loudness, find pauses
//  - transcribe: Whisper running in the browser (transformers.js), word by word, free and private
//  - plan: cuts (pauses, "um"/"uh", repeated takes), captions, keyword boxes, number callouts, photo spots
//  - render: draws any moment of the finished video onto a canvas (preview and export use the same code)
// Times: "source" = seconds in the original file; "output" = seconds in the edited video.

export const ACCENTS = { lime: "#e6f56b", silver: "#d9dee6", sky: "#5cc8ff", white: "#ffffff" };
const FILLERS = new Set(["um", "uh", "erm", "uhm", "hmm", "mm", "ah", "er"]);
const STOP = new Set("a an the and or but so to of in on at for with from by is are was were be been am i you he she it we they this that these those my your our their its as if then than just very really also not no yes do does did have has had can could will would should".split(" "));

// ---- audio ---------------------------------------------------------------------------------------
export async function decodeAudio(file) {
  const buf = await file.arrayBuffer();
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  let decoded;
  try { decoded = await ac.decodeAudioData(buf.slice(0)); } finally { ac.close?.(); }
  // Whisper wants mono 16 kHz.
  const len = Math.ceil(decoded.duration * 16000);
  const off = new OfflineAudioContext(1, Math.max(1, len), 16000);
  const src = off.createBufferSource(); src.buffer = decoded; src.connect(off.destination); src.start();
  const out = await off.startRendering();
  return { pcm: out.getChannelData(0), duration: decoded.duration };
}

// Loudness every 20 ms, in dB.
export function loudness(pcm, rate = 16000, hop = 0.02) {
  const n = Math.floor(pcm.length / (rate * hop)), step = Math.floor(rate * hop), db = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0; const o = i * step;
    for (let j = 0; j < step; j++) { const v = pcm[o + j] || 0; s += v * v; }
    db[i] = 10 * Math.log10(s / step + 1e-10);
  }
  return { db, hop };
}

// Quiet stretches longer than minGap seconds, as [start, end] in seconds.
export function findPauses({ db, hop }, minGap = 0.45) {
  const sorted = Array.from(db).sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.1)] ?? -80, speech = sorted[Math.floor(sorted.length * 0.7)] ?? -20;
  const thr = floor + (speech - floor) * 0.28; // between the room noise and normal speech
  const out = []; let start = -1;
  for (let i = 0; i <= db.length; i++) {
    const quiet = i < db.length && db[i] < thr;
    if (quiet && start < 0) start = i;
    if (!quiet && start >= 0) { const s = start * hop, e = i * hop; if (e - s >= minGap) out.push([s, e]); start = -1; }
  }
  return out;
}

// ---- transcription (Whisper in the browser) --------------------------------------------------------
let asrPipe = null;
export async function transcribe(pcm, onStatus = () => {}) {
  const T = await import("https://cdn.jsdelivr.net/npm/@huggingface/transformers@3");
  T.env.allowLocalModels = false;
  const device = navigator.gpu ? "webgpu" : "wasm";
  const tries = [
    ["onnx-community/whisper-base_timestamped", { device, dtype: device === "webgpu" ? "fp32" : "q8" }],
    ["onnx-community/whisper-tiny_timestamped", { device: "wasm", dtype: "q8" }],
  ];
  let lastErr;
  for (const [model, opts] of tries) {
    try {
      if (!asrPipe || asrPipe.model_id !== model) {
        onStatus(`Downloading the speech model (one time, about ${model.includes("tiny") ? "40" : "80"} MB)…`);
        asrPipe = await T.pipeline("automatic-speech-recognition", model, {
          ...opts,
          progress_callback: (p) => { if (p.status === "progress" && p.total) onStatus(`Downloading the speech model… ${Math.round((p.loaded / p.total) * 100)}%`); },
        });
        asrPipe.model_id = model;
      }
      onStatus("Listening to your video and writing the captions…");
      const out = await asrPipe(pcm, { return_timestamps: "word", chunk_length_s: 30, stride_length_s: 5, language: "english", task: "transcribe" });
      const words = (out.chunks || []).map((c) => ({ w: String(c.text || "").trim(), s: c.timestamp?.[0] ?? 0, e: c.timestamp?.[1] ?? (c.timestamp?.[0] ?? 0) + 0.3 }))
        .filter((x) => x.w);
      if (!words.length && out.text) return spreadWords(out.text, pcm.length / 16000);
      return fixTimes(words);
    } catch (err) { lastErr = err; asrPipe = null; console.warn("whisper", model, err); }
  }
  throw new Error(`The speech model couldn't run in this browser (${lastErr?.message || lastErr}). Use Chrome or Edge on a computer.`);
}
function fixTimes(words) {
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!(w.e > w.s)) w.e = (words[i + 1]?.s ?? w.s + 0.35);
    if (w.e - w.s > 1.6) w.e = w.s + 1.6; // a word never lasts this long: it's a pause after it
  }
  return words;
}
function spreadWords(text, dur) {
  const ws = text.trim().split(/\s+/); const step = dur / Math.max(1, ws.length);
  return ws.map((w, i) => ({ w, s: i * step, e: (i + 1) * step }));
}

// ---- planning ------------------------------------------------------------------------------------
const norm = (w) => w.toLowerCase().replace(/[^a-z0-9$%.,']/g, "").replace(/[.,']+$/, "");
const isNumber = (w) => /^\$?\d[\d,]*(\.\d+)?%?$|^\d+(\.\d+)?(k|m|gb|tb|mah|hz|w)$/i.test(w.replace(/[.,!?]+$/, ""));

// Keeps everything except pauses, filler words and (if found) the first of two repeated takes.
export function autoCuts(duration, pauses, words, { trimFillers = true, pad = 0.1 } = {}) {
  const cuts = [];
  for (const [s, e] of pauses) {
    const cs = s === 0 ? 0 : s + pad, ce = e >= duration - 0.05 ? duration : e - pad;
    if (ce - cs > 0.2) cuts.push({ s: cs, e: ce, why: s === 0 ? "start" : e >= duration - 0.05 ? "end" : "pause" });
  }
  if (trimFillers) for (const w of words) if (FILLERS.has(norm(w.w))) cuts.push({ s: Math.max(0, w.s - 0.03), e: w.e + 0.03, why: "filler" });
  return segmentsFrom(duration, mergeRanges(cuts));
}
// Repeated takes: the same 3 words said twice within 12 seconds usually means you restarted a sentence.
export function retakes(words) {
  const out = [];
  const tri = (i) => [words[i], words[i + 1], words[i + 2]].map((x) => norm(x?.w || "")).join(" ");
  for (let i = 0; i < words.length - 3; i++) {
    const a = tri(i); if (a.split(" ").filter((x) => !STOP.has(x)).length < 1) continue;
    for (let j = i + 3; j < words.length - 2 && words[j].s - words[i].s < 12; j++) {
      if (tri(j) === a) { out.push({ s: words[i].s, e: words[j].s - 0.05, text: words.slice(i, j).map((x) => x.w).join(" ") }); i = j; break; }
    }
  }
  return out;
}
export function mergeRanges(rs) {
  const a = rs.filter((r) => r.e > r.s).sort((x, y) => x.s - y.s), out = [];
  for (const r of a) { const l = out[out.length - 1]; if (l && r.s <= l.e + 0.02) { l.e = Math.max(l.e, r.e); l.why = l.why === r.why ? l.why : "mixed"; } else out.push({ ...r }); }
  return out;
}
// Turns cut ranges into an ordered list of segments, each kept or cut.
export function segmentsFrom(duration, cuts) {
  const segs = []; let t = 0;
  for (const c of cuts) {
    if (c.s > t + 0.01) segs.push({ s: t, e: c.s, keep: true });
    segs.push({ s: Math.max(t, c.s), e: Math.min(duration, c.e), keep: false, why: c.why });
    t = Math.min(duration, c.e);
  }
  if (t < duration - 0.01) segs.push({ s: t, e: duration, keep: true });
  return segs.filter((x) => x.e - x.s > 0.01);
}
export function applyCut(segs, s, e, why = "manual") {
  const cuts = segs.filter((x) => !x.keep).map(({ s, e, why }) => ({ s, e, why })).concat({ s, e, why });
  const dur = segs[segs.length - 1]?.e || e;
  return segmentsFrom(dur, mergeRanges(cuts));
}
export function splitAt(segs, t) {
  const i = segs.findIndex((x) => t > x.s + 0.05 && t < x.e - 0.05); if (i < 0) return segs;
  const x = segs[i]; return [...segs.slice(0, i), { ...x, e: t }, { ...x, s: t }, ...segs.slice(i + 1)];
}

// Output timeline from the kept segments: each gets outStart, plus a gentle alternating punch-in.
export function timeline(segs, { punch = true } = {}) {
  let o = 0, k = 0; const kept = [];
  for (const s of segs) if (s.keep) { kept.push({ ...s, out: o, zoom: punch ? (k++ % 2 ? 1.12 : 1.0) : 1 }); o += s.e - s.s; }
  return { kept, duration: o };
}
export function srcToOut(tl, t) { for (const s of tl.kept) if (t >= s.s && t < s.e) return s.out + (t - s.s); return null; }
export function outToSrc(tl, o) {
  for (const s of tl.kept) if (o >= s.out && o < s.out + (s.e - s.s)) return { t: s.s + (o - s.out), seg: s };
  const l = tl.kept[tl.kept.length - 1]; return l ? { t: l.e - 0.001, seg: l } : { t: 0, seg: null };
}

// Captions in groups (1 word for the "one word" style, up to 3 otherwise), with keywords marked.
export function buildCaptions(words, { style = "one", keywords = [] } = {}) {
  const keys = new Set(keywords.map((k) => norm(String(k))).filter(Boolean));
  const caps = []; const per = style === "one" ? 1 : style === "three" ? 3 : 6;
  let group = [];
  const flush = () => { if (!group.length) return; caps.push({ id: Math.random().toString(36).slice(2, 9), s: group[0].s, e: group[group.length - 1].e, text: group.map((g) => g.w).join(" "), key: group.some((g) => g.key) }); group = []; };
  for (const w of words) {
    if (FILLERS.has(norm(w.w))) continue;
    const key = keys.has(norm(w.w)) || isNumber(w.w) || /^(buy|skip|wait|worth|waste)$/i.test(norm(w.w));
    const item = { ...w, w: w.w.replace(/^[,.]+/, ""), key };
    if (group.length && (group.length >= per || w.s - group[group.length - 1].e > 0.35 || /[.!?]$/.test(group[group.length - 1].w))) flush();
    group.push(item);
    if (key && style !== "classic") flush();
  }
  flush();
  for (let i = 0; i < caps.length - 1; i++) if (caps[i + 1].s - caps[i].e < 0.25) caps[i].e = caps[i + 1].s; // no flicker between words
  return caps;
}

// Big number callouts: prices, percentages and figures, with the word after them as the label.
export function buildStats(words) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const raw = words[i].w.replace(/[.,!?]+$/, "");
    if (!isNumber(raw) || raw.length < 2 || /^\d$/.test(raw)) continue;
    if (!/\$|%|\d{2,}/.test(raw)) continue;
    const label = words.slice(i + 1, i + 3).map((x) => x.w.replace(/[.,!?]+$/, "")).filter((x) => !STOP.has(norm(x))).slice(0, 2).join(" ");
    if (out.length && words[i].s - out[out.length - 1].s < 4) continue; // not too many
    out.push({ id: Math.random().toString(36).slice(2, 9), s: words[i].s, e: words[i].s + 1.8, big: raw, small: label });
  }
  return out;
}

// Where each photo goes: where its file name is said ("bose.jpg" -> "Bose"), else spread across the video.
export function placePhotos(photos, words, tl) {
  const used = new Set(); const placed = [];
  photos.forEach((p, i) => {
    const tokens = p.name.toLowerCase().replace(/\.[a-z0-9]+$/, "").split(/[^a-z0-9]+/).filter((t) => t.length > 2 && !STOP.has(t) && !/^(img|image|photo|dsc|pxl|screenshot|\d+)$/.test(t));
    let hit = null;
    for (const w of words) { if (tokens.includes(norm(w.w)) && !used.has(w.s)) { const o = srcToOut(tl, w.s); if (o != null) { hit = { at: o, because: w.w }; used.add(w.s); break; } } }
    if (!hit) { const slot = ((tl.duration - 2.6) * (i + 1)) / (photos.length + 1); hit = { at: Math.max(1.5, slot), because: null }; }
    placed.push({ ...p, at: Math.max(0, Math.min(tl.duration - 2.6 - 2.2, hit.at)), dur: 2.2, because: hit.because, mode: p.mode || "full" });
  });
  return placed.sort((a, b) => a.at - b.at);
}

// Smart suggestions shown beside the editor.
export function suggest({ duration, segs, tl, words, photos, retakesFound, stats }) {
  const out = [];
  const cut = segs.filter((s) => !s.keep);
  const pauses = cut.filter((s) => s.why === "pause" || s.why === "start" || s.why === "end");
  const fillers = cut.filter((s) => s.why === "filler").length;
  if (pauses.length) out.push({ kind: "done", text: `Cut ${pauses.length} pause${pauses.length === 1 ? "" : "s"} (${pauses.reduce((n, s) => n + s.e - s.s, 0).toFixed(1)}s of dead air).` });
  if (fillers) out.push({ kind: "done", text: `Cut ${fillers} “um” and “uh” sound${fillers === 1 ? "" : "s"}.` });
  for (const r of retakesFound) out.push({ kind: "cut", text: `You seem to restart at ${fmt(r.e)}: “${r.text.slice(0, 60)}${r.text.length > 60 ? "…" : ""}”. Cut the first take?`, s: r.s, e: r.e });
  const first = words.find((w) => !FILLERS.has(norm(w.w)));
  if (first && srcToOut(tl, first.s) > 1.2) out.push({ kind: "tip", text: `Your first word comes ${srcToOut(tl, first.s).toFixed(1)}s in. The first 1.5 seconds decide if people stay: start on the payoff.` });
  if (tl.duration > 60) out.push({ kind: "tip", text: `It's ${Math.round(tl.duration)}s long. Shorts and Reels do best under 60s: look for a part you can cut.` });
  else if (tl.duration < 15 && words.length > 5) out.push({ kind: "tip", text: `It's only ${Math.round(tl.duration)}s. That's fine for a quick hit; 25 to 45 seconds gives room for a verdict.` });
  if (stats.length) out.push({ kind: "done", text: `Added ${stats.length} number callout${stats.length === 1 ? "" : "s"} where you say prices or figures.` });
  const named = photos.filter((p) => p.because); if (named.length) out.push({ kind: "done", text: `Put ${named.length} photo${named.length === 1 ? "" : "s"} where you mention ${named.map((p) => `“${p.because}”`).slice(0, 3).join(", ")}.` });
  if (photos.length && photos.length > named.length) out.push({ kind: "tip", text: "Name your photo files after what's in them (bose.jpg, price.png) and they'll land where you say that word." });
  if (!photos.length) out.push({ kind: "tip", text: "Add 2-4 photos (the product, the price, a screenshot). A cutaway every few seconds keeps people watching." });
  if (!words.some((w) => /^(buy|skip|wait|worth)$/i.test(norm(w.w)))) out.push({ kind: "tip", text: "No verdict heard. Pick BUY, WAIT or SKIP for the end card so every video ends like a TechByDave verdict." });
  return out;
}
export const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

// ---- rendering --------------------------------------------------------------------------------------
const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
const spring = (t) => { t = Math.min(1, Math.max(0, t)); return 1 + Math.sin(t * Math.PI * 1.2) * (1 - t) * 0.18; };
function rrect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function cover(ctx, src, sw, sh, W, H, zoom = 1, ox = 0.5, oy = 0.45) {
  const s = Math.max(W / sw, H / sh) * zoom, w = sw * s, h = sh * s;
  ctx.drawImage(src, (W - w) * ox, (H - h) * oy, w, h);
}

// Draws the edited video at output time o. p = project; v = the <video> showing the right source frame.
export function drawFrame(ctx, W, H, o, p, v) {
  const { tl, opts } = p;
  const at = outToSrc(tl, o), seg = at.seg, t = at.t;
  const vertical = H > W;
  ctx.save();
  ctx.fillStyle = "#05070d"; ctx.fillRect(0, 0, W, H);
  if (v && v.videoWidth) {
    const into = seg ? (t - seg.s) : 0;
    const z = (seg?.zoom || 1) * (opts.punch ? 1 + Math.min(0.04, into * 0.008) : 1);
    const srcVertical = v.videoHeight > v.videoWidth;
    if (!vertical && srcVertical) { // vertical clip in a wide frame: blurred fill behind
      ctx.filter = "blur(28px) brightness(.55)"; cover(ctx, v, v.videoWidth, v.videoHeight, W, H, 1.1); ctx.filter = "none";
      const h = H, w = h * v.videoWidth / v.videoHeight; ctx.drawImage(v, (W - w) / 2, 0, w, h);
    } else cover(ctx, v, v.videoWidth, v.videoHeight, W, H, z);
  }
  // Photos (cutaways)
  const ph = p.photos.find((x) => o >= x.at && o < x.at + x.dur);
  if (ph?.bmp) {
    const k = (o - ph.at) / ph.dur, inT = ease((o - ph.at) / 0.18), outT = ease((ph.at + ph.dur - o) / 0.18);
    const a = Math.min(inT, outT);
    if (ph.mode === "card") {
      const cw = W * 0.84, ch = Math.min(H * 0.5, cw * ph.bmp.height / ph.bmp.width), cx = (W - cw) / 2, cy = H * 0.2 + (1 - a) * 40;
      ctx.globalAlpha = a; ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = 40; ctx.shadowOffsetY = 18;
      rrect(ctx, cx, cy, cw, ch, 28); ctx.fillStyle = "#fff"; ctx.fill(); ctx.shadowColor = "transparent";
      ctx.save(); rrect(ctx, cx, cy, cw, ch, 28); ctx.clip(); ctx.translate(cx, cy); cover(ctx, ph.bmp, ph.bmp.width, ph.bmp.height, cw, ch, 1 + k * 0.05); ctx.restore();
    } else {
      ctx.globalAlpha = a; ctx.save(); ctx.translate(0, (1 - a) * 30);
      cover(ctx, ph.bmp, ph.bmp.width, ph.bmp.height, W, H, 1.04 + k * 0.07); ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  const S = Math.min(W, H) / 1080; // scale for 1080-wide designs
  const accent = ACCENTS[opts.accent] || opts.accent || ACCENTS.lime;
  // Hook title for the first seconds
  if (opts.hookTitle && o < 3.2) {
    const a = Math.min(ease(o / 0.25), ease((3.2 - o) / 0.3));
    ctx.globalAlpha = a; ctx.font = `800 ${Math.round(46 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`; ctx.textBaseline = "top";
    const lines = wrap(ctx, opts.hookTitle, W * 0.8).slice(0, 3); let y = vertical ? H * 0.11 : H * 0.08;
    for (const l of lines) {
      const w = ctx.measureText(l).width, pad = 16 * S;
      rrect(ctx, (W - w) / 2 - pad, y - pad * 0.55, w + pad * 2, 46 * S * 1.18 + pad * 0.6, 12 * S); ctx.fillStyle = "rgba(10,17,36,.82)"; ctx.fill();
      ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.fillText(l, W / 2, y); y += 46 * S * 1.32;
    }
    ctx.globalAlpha = 1;
  }
  // Number callouts
  const st = opts.stats ? p.stats.find((x) => t >= x.s && t < x.e && srcToOut(tl, x.s) != null) : null;
  if (st) {
    const k = (t - st.s) / (st.e - st.s), pop = spring(k * 3), a = Math.min(1, ease(k * 6), ease((1 - k) * 6));
    const cy = vertical ? H * 0.36 : H * 0.3;
    ctx.globalAlpha = a; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    ctx.save(); ctx.translate(W / 2, cy); ctx.scale(pop, pop);
    ctx.font = `800 ${Math.round(190 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.shadowColor = "rgba(0,0,0,.5)"; ctx.shadowBlur = 24 * S; ctx.fillStyle = accent; ctx.fillText(st.big, 0, 0); ctx.shadowColor = "transparent";
    const bw = ctx.measureText(st.big).width * ease(k * 4);
    ctx.fillStyle = accent; rrect(ctx, -bw / 2, 26 * S, bw, 11 * S, 6 * S); ctx.fill();
    if (st.small) { ctx.font = `700 ${Math.round(54 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`; ctx.fillStyle = "#fff"; ctx.shadowColor = "rgba(0,0,0,.6)"; ctx.shadowBlur = 14 * S; ctx.fillText(st.small, 0, 104 * S); }
    ctx.restore(); ctx.globalAlpha = 1;
  }
  // Captions
  const inEnd = opts.endCard && tl.duration > 6 && o > tl.duration - 2.6;
  if (opts.captions && !inEnd) {
    const c = p.captions.find((x) => t >= x.s && t < x.e);
    if (c && !(st && opts.stats && /\d/.test(c.text))) drawCaption(ctx, W, H, c, t, opts, accent, S, vertical);
  }
  // Progress bar
  if (opts.progress && tl.duration) { ctx.fillStyle = "rgba(255,255,255,.18)"; ctx.fillRect(0, 0, W, 6 * S); ctx.fillStyle = accent; ctx.fillRect(0, 0, W * Math.min(1, o / tl.duration), 6 * S); }
  // End card
  const endLen = 2.6;
  if (opts.endCard && tl.duration > 6 && o > tl.duration - endLen) {
    const k = ease((o - (tl.duration - endLen)) / 0.35);
    ctx.fillStyle = `rgba(5,9,19,${0.78 * k})`; ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = k; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const v2 = { BUY: ["BUY", "#2fbf71"], WAIT: ["WAIT", "#f5a524"], SKIP: ["SKIP", "#ef5a5a"] }[opts.verdict];
    let y = H * 0.42;
    if (v2) {
      ctx.save(); ctx.translate(W / 2, y); ctx.rotate(-0.05); ctx.scale(spring(k), spring(k));
      ctx.font = `800 ${Math.round(120 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`; const w = ctx.measureText(v2[0]).width;
      ctx.lineWidth = 10 * S; ctx.strokeStyle = v2[1]; rrect(ctx, -w / 2 - 40 * S, -85 * S, w + 80 * S, 170 * S, 26 * S); ctx.stroke();
      ctx.fillStyle = v2[1]; ctx.fillText(v2[0], 0, 6 * S); ctx.restore(); y += 170 * S;
    }
    ctx.font = `800 ${Math.round(60 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`; ctx.fillStyle = "#fff"; ctx.fillText("@techby_dave", W / 2, y);
    ctx.font = `600 ${Math.round(38 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`; ctx.fillStyle = accent; ctx.fillText("Full verdict at techbydave.com", W / 2, y + 70 * S);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function drawCaption(ctx, W, H, c, t, opts, accent, S, vertical) {
  const k = (t - c.s) / 0.12, pop = 0.86 + 0.14 * ease(k);
  const size = opts.style === "classic" ? 54 : c.key ? 84 : 78;
  ctx.font = `800 ${Math.round(size * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  const text = opts.style === "classic" ? c.text : c.key ? c.text.toUpperCase() : c.text.toLowerCase();
  const lines = wrap(ctx, text, W * 0.82).slice(0, 2);
  const lh = size * S * 1.15; let y = (vertical ? H * 0.64 : H * 0.8) - ((lines.length - 1) * lh) / 2;
  ctx.save(); ctx.translate(W / 2, y); ctx.scale(pop, pop); ctx.translate(-W / 2, -y);
  for (const l of lines) {
    if (c.key && opts.style !== "classic") {
      const w = ctx.measureText(l).width, pad = 18 * S;
      rrect(ctx, W / 2 - w / 2 - pad, y - lh / 2, w + pad * 2, lh, 12 * S); ctx.fillStyle = accent; ctx.fill();
      ctx.fillStyle = "#0a1124"; ctx.fillText(l, W / 2, y + 2 * S);
    } else {
      if (opts.style === "classic") { const w = ctx.measureText(l).width, pad = 14 * S; rrect(ctx, W / 2 - w / 2 - pad, y - lh / 2, w + pad * 2, lh, 10 * S); ctx.fillStyle = "rgba(0,0,0,.6)"; ctx.fill(); }
      ctx.lineJoin = "round"; ctx.lineWidth = 9 * S; ctx.strokeStyle = "rgba(0,0,0,.55)"; ctx.strokeText(l, W / 2, y);
      ctx.shadowColor = "rgba(0,0,0,.45)"; ctx.shadowBlur = 16 * S; ctx.fillStyle = "#fff"; ctx.fillText(l, W / 2, y); ctx.shadowColor = "transparent";
    }
    y += lh;
  }
  ctx.restore();
}
function wrap(ctx, text, max) {
  const out = []; let line = "";
  for (const w of String(text).split(/\s+/)) { const tt = line ? `${line} ${w}` : w; if (ctx.measureText(tt).width > max && line) { out.push(line); line = w; } else line = tt; }
  if (line) out.push(line); return out;
}
