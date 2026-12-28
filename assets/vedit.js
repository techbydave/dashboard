// Video editor page: upload a video (and photos), get an automatic first cut with captions and motion
// graphics, adjust anything, then download versions for TikTok, Reels, Shorts, X and YouTube.
// Everything runs in this browser tab: the video never leaves the computer.

import * as E from "./vedit-engine.js?v=1";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const PLATFORMS = [
  { id: "tiktok", name: "TikTok", aspect: "9:16", note: "1080×1920 · best under 60s" },
  { id: "reels", name: "Instagram Reels", aspect: "9:16", note: "1080×1920 · best under 90s" },
  { id: "shorts", name: "YouTube Shorts", aspect: "9:16", note: "1080×1920 · up to 3 minutes" },
  { id: "x", name: "X", aspect: "9:16", note: "1080×1920 or wide 1920×1080 · up to 2:20", choose: true },
  { id: "youtube", name: "YouTube", aspect: "16:9", note: "1920×1080 · a regular video" },
];
const SIZE = { "9:16": [1080, 1920], "16:9": [1920, 1080] };

// ---- player: two video elements so cuts are instant (the next clip is ready before it's needed) ----
class Player {
  constructor(url, project, onTime) {
    this.p = project; this.onTime = onTime;
    this.v = [0, 1].map(() => { const v = document.createElement("video"); v.src = url; v.preload = "auto"; v.playsInline = true; v.crossOrigin = "anonymous"; return v; });
    this.ac = new (window.AudioContext || window.webkitAudioContext)();
    this.monitor = this.ac.createGain(); this.monitor.connect(this.ac.destination);
    this.dest = this.ac.createMediaStreamDestination();
    for (const v of this.v) { const s = this.ac.createMediaElementSource(v); s.connect(this.monitor); s.connect(this.dest); }
    this.a = 0; this.out = 0; this.playing = false; this.targets = [];
  }
  get video() { return this.v[this.a]; }
  async ready() { await Promise.all(this.v.map((v) => (v.readyState >= 1 ? 0 : new Promise((r) => v.addEventListener("loadedmetadata", r, { once: true }))))); }
  seekEl(v, t) { return new Promise((r) => { if (Math.abs(v.currentTime - t) < 0.01 && v.readyState >= 2) return r(); const done = () => r(); v.addEventListener("seeked", done, { once: true }); v.currentTime = t; setTimeout(done, 1500); }); }
  nextSeg(seg) { const k = this.p.tl.kept; const i = k.indexOf(seg); return i >= 0 ? k[i + 1] : null; }
  async seek(o) {
    this.pause(); this.out = Math.max(0, Math.min(o, this.p.tl.duration - 0.001));
    const at = E.outToSrc(this.p.tl, this.out); await this.seekEl(this.video, at.t); this.onTime(this.out);
  }
  async play() {
    if (this.playing || !this.p.tl.kept.length) return;
    await this.ac.resume();
    if (this.out >= this.p.tl.duration - 0.05) this.out = 0;
    const at = E.outToSrc(this.p.tl, this.out); this.seg = at.seg;
    await this.seekEl(this.video, at.t);
    const nx = this.nextSeg(this.seg); if (nx) this.seekEl(this.v[1 - this.a], nx.s);
    this.playing = true; await this.video.play().catch(() => {});
    const loop = () => { if (!this.playing) return; this.tick(); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }
  tick() {
    const v = this.video, seg = this.seg; if (!seg) return this.stop();
    if (v.currentTime >= seg.e - 0.03 || v.ended) {
      const nx = this.nextSeg(seg);
      if (!nx) { this.out = this.p.tl.duration; this.onTime(this.out); return this.stop(true); }
      const other = this.v[1 - this.a];
      other.play().catch(() => {}); v.pause(); this.a = 1 - this.a; this.seg = nx;
      const nn = this.nextSeg(nx); if (nn) this.seekEl(v, nn.s);
    }
    this.out = this.seg.out + Math.max(0, this.video.currentTime - this.seg.s);
    this.onTime(this.out);
  }
  pause() { this.playing = false; cancelAnimationFrame(this.raf); this.v.forEach((v) => v.pause()); }
  stop(ended) { this.pause(); this.onEnd?.(ended); }
  destroy() { this.pause(); this.v.forEach((v) => { v.removeAttribute("src"); v.load(); }); this.ac.close?.(); }
}

export function createVideoEditor({ root, toast }) {
  let P = null;          // project
  let player = null, raf = 0;
  const undo = [];
  const $ = (q) => root.querySelector(q);
  let script = null;
  const readScript = () => { try { return JSON.parse(sessionStorage.getItem("tbd-editor-script") || "null"); } catch { return null; } };

  // ---- start screen -----------------------------------------------------------------------------
  function start() {
    script = readScript();
    root.innerHTML = `<div class="ve-start">
      <label class="ve-drop" id="ve-drop"><input type="file" accept="video/*" id="ve-file" hidden>
        <svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="14" height="14" rx="2.5"/><path d="m16.5 10 5-3v10l-5-3"/></svg>
        <b>Upload a video of yourself</b><span>Talking to camera, an unboxing or a tech news take. MP4 or MOV, up to about 10 minutes.</span>
        <span class="btn primary">Choose a video</span></label>
      <div class="ve-start-side">
        <label class="ve-photos-pick"><input type="file" accept="image/*" multiple id="ve-photos0" hidden><b>＋ Add photos (optional)</b><span>Product shots, prices, screenshots. Name them after what's in them (bose.jpg) and they land where you say that word.</span></label>
        <ul class="ve-ph0" id="ve-ph0"></ul>
        ${script ? `<div class="ve-script-note"><b>Using your script:</b> ${esc(script.title)}. Its keywords get highlighted and its verdict goes on the end card.</div>` : ""}
        <p class="muted small">Runs in this tab. Your video isn't uploaded anywhere. The first time, the free speech model downloads once (about 80 MB) to write the captions. Chrome or Edge on a computer works best.</p>
      </div></div>`;
    const pending = [];
    $("#ve-photos0").onchange = (e) => { for (const f of e.target.files) pending.push(f); $("#ve-ph0").innerHTML = pending.map((f) => `<li>${esc(f.name)}</li>`).join(""); };
    const go = (f) => { if (!f || !/^video\//.test(f.type)) { toast("Pick a video file (MP4 or MOV).", true); return; } analyze(f, pending); };
    $("#ve-file").onchange = (e) => go(e.target.files[0]);
    const drop = $("#ve-drop");
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); const fs = [...e.dataTransfer.files]; fs.filter((f) => /^image\//.test(f.type)).forEach((f) => pending.push(f)); go(fs.find((f) => /^video\//.test(f.type))); };
  }

  // ---- analysis ----------------------------------------------------------------------------------
  async function analyze(file, photoFiles) {
    const steps = ["Reading your video", "Finding pauses", "Writing captions", "Planning the edit"];
    let step = 0, detail = "";
    const show = () => { root.innerHTML = `<div class="ve-work"><h3>Editing ${esc(file.name)}</h3><ol>${steps.map((s, i) => `<li class="${i < step ? "done" : i === step ? "on" : ""}">${esc(s)}${i === step && detail ? `<span>${esc(detail)}</span>` : ""}</li>`).join("")}</ol><p class="muted small">Keep this tab open. A one-minute video usually takes under a minute once the speech model is downloaded.</p></div>`; };
    show();
    try {
      const url = URL.createObjectURL(file);
      const probe = document.createElement("video"); probe.src = url; probe.preload = "metadata";
      await new Promise((r, j) => { probe.onloadedmetadata = r; probe.onerror = () => j(new Error("This browser can't open that video. Try an MP4.")); });
      const audio = await E.decodeAudio(file).catch(() => null);
      step = 1; show();
      const duration = probe.duration;
      const pauses = audio ? E.findPauses(E.loudness(audio.pcm)) : [];
      step = 2; show();
      let words = [], asrNote = "";
      if (audio) {
        try { words = await E.transcribe(audio.pcm, (t) => { detail = t; show(); }); }
        catch (err) { asrNote = err.message; }
      } else asrNote = "This video has no sound track I could read, so there are no captions.";
      detail = ""; step = 3; show();
      const segs = E.autoCuts(duration, pauses, words);
      const tl = E.timeline(segs);
      const keywords = [...(script?.caption_keywords || []), ...((script?.lines || []).map((l) => l.on_screen).join(" ").split(/\s+/))].filter(Boolean);
      P = {
        file, url, name: file.name.replace(/\.[^.]+$/, ""), duration, w: probe.videoWidth, h: probe.videoHeight,
        words, segs, tl, keywords, retakes: E.retakes(words), asrNote,
        captions: E.buildCaptions(words, { style: "one", keywords }), stats: E.buildStats(words), photos: [],
        opts: { style: "one", accent: "lime", captions: true, stats: true, punch: true, progress: true, endCard: true, verdict: script?.verdict && script.verdict !== "NONE" ? script.verdict : "", hookTitle: script?.title || "" },
        aspect: probe.videoHeight >= probe.videoWidth ? "9:16" : "16:9", sel: null, exports: {},
      };
      await addPhotos(photoFiles, false);
      P.suggestions = E.suggest({ duration, segs, tl, words, photos: P.photos, retakesFound: P.retakes, stats: P.stats });
      await document.fonts.load('800 40px "Plus Jakarta Sans"').catch(() => {});
      editor();
    } catch (err) {
      root.innerHTML = `<div class="ve-work"><p class="form-msg">${esc(err.message || err)}</p><button class="btn" type="button" id="ve-again">Try another video</button></div>`;
      $("#ve-again").onclick = start;
    }
  }

  async function addPhotos(files, announce = true) {
    const fresh = [];
    for (const f of files) {
      try { const bmp = await createImageBitmap(f); fresh.push({ id: Math.random().toString(36).slice(2, 9), name: f.name, url: URL.createObjectURL(f), bmp, mode: "full" }); }
      catch { toast(`Couldn't open ${f.name}.`, true); }
    }
    if (!fresh.length) return;
    const placed = E.placePhotos(fresh, P.words, P.tl);
    P.photos = [...P.photos, ...placed].sort((a, b) => a.at - b.at);
    if (announce) { snapshot(); refreshSuggestions(); renderAll(); toast(`Added ${placed.length} photo${placed.length === 1 ? "" : "s"}.`); }
  }

  // ---- undo -------------------------------------------------------------------------------------------
  const state = () => JSON.stringify({ segs: P.segs, captions: P.captions, stats: P.stats, photos: P.photos.map(({ id, at, dur, mode }) => ({ id, at, dur, mode })), opts: P.opts });
  function snapshot() { undo.push(state()); if (undo.length > 60) undo.shift(); P.exports = {}; }
  function doUndo() {
    if (undo.length < 2) { toast("Nothing to undo."); return; }
    undo.pop(); const s = JSON.parse(undo[undo.length - 1]);
    P.segs = s.segs; P.captions = s.captions; P.stats = s.stats; P.opts = s.opts;
    for (const x of s.photos) { const ph = P.photos.find((p) => p.id === x.id); if (ph) Object.assign(ph, x); }
    P.photos = P.photos.filter((p) => s.photos.some((x) => x.id === p.id));
    retime(); renderAll();
  }
  function retime() {
    P.tl = E.timeline(P.segs, { punch: P.opts.punch }); player && (player.p = P);
    const last = P.tl.duration - (P.opts.endCard ? 2.6 : 0);
    for (const ph of P.photos) ph.at = Math.max(0, Math.min(ph.at, last - ph.dur));
  }
  function refreshSuggestions() { P.suggestions = E.suggest({ duration: P.duration, segs: P.segs, tl: P.tl, words: P.words, photos: P.photos, retakesFound: P.retakes.filter((r) => !P.segs.some((s) => !s.keep && s.s <= r.s + 0.05 && s.e >= r.e - 0.05)), stats: P.stats }); }

  // ---- editor screen ----------------------------------------------------------------------------------
  function editor() {
    undo.length = 0; snapshot();
    root.innerHTML = `<div class="ve">
      <div class="ve-left">
        <div class="ve-stage ${P.aspect === "16:9" ? "wide" : ""}"><canvas id="ve-canvas"></canvas><button class="ve-big-play" type="button" data-play aria-label="Play">▶</button></div>
        <div class="ve-controls">
          <button class="btn sm" type="button" data-play>Play</button>
          <span class="ve-time" id="ve-time">0:00 / 0:00</span>
          <div class="seg ve-aspect" role="radiogroup" aria-label="Preview shape">${["9:16", "16:9"].map((a) => `<button type="button" role="radio" data-aspect="${a}" aria-checked="${P.aspect === a}">${a === "9:16" ? "Vertical" : "Wide"}</button>`).join("")}</div>
          <span class="spacer"></span>
          <button class="btn ghost sm" type="button" data-split title="Split at the playhead (S)">Split</button>
          <button class="btn ghost sm" type="button" data-toggle-cut title="Cut or bring back the selected clip (Delete)">Cut clip</button>
          <button class="btn ghost sm" type="button" data-undo title="Undo (Ctrl+Z)">Undo</button>
        </div>
        <div class="ve-tl">
          <div class="ve-track-label">Clips <span class="muted small">click a clip to select it · grey = cut</span></div>
          <div class="ve-track" id="ve-src"></div>
          <div class="ve-track-label">Photos <span class="muted small">drag to move</span></div>
          <div class="ve-track ve-phtrack" id="ve-phtrack"></div>
        </div>
      </div>
      <aside class="ve-panel">
        <div class="ve-tabs" role="tablist">${[["sug", "Suggestions"], ["cap", "Captions"], ["ph", "Photos"], ["style", "Style"], ["out", "Export"]].map(([k, l], i) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${i === 0}">${l}</button>`).join("")}</div>
        <div class="ve-tabbody" id="ve-body"></div>
      </aside></div>`;
    player?.destroy();
    player = new Player(P.url, P, (o) => { draw(o); });
    player.onEnd = () => setPlayLabel(false);
    player.ready().then(() => player.seek(0));
    sizeCanvas(); tab("sug"); drawTracks();
  }

  function sizeCanvas() {
    const c = $("#ve-canvas"); if (!c) return;
    const [W, H] = P.aspect === "9:16" ? [540, 960] : [960, 540];
    c.width = W; c.height = H; $(".ve-stage").classList.toggle("wide", P.aspect === "16:9");
  }
  function draw(o) {
    const c = $("#ve-canvas"); if (!c || !player) return;
    E.drawFrame(c.getContext("2d"), c.width, c.height, o, P, player.video);
    const tt = $("#ve-time"); if (tt) tt.textContent = `${E.fmt(o)} / ${E.fmt(P.tl.duration)}`;
    const ph = $("#ve-playhead"); if (ph) { const at = E.outToSrc(P.tl, o).t; ph.style.left = `${(at / P.duration) * 100}%`; }
  }
  function setPlayLabel(on) { root.querySelectorAll("[data-play]").forEach((b) => { b.textContent = b.classList.contains("ve-big-play") ? (on ? "" : "▶") : on ? "Pause" : "Play"; b.classList.toggle("hide", b.classList.contains("ve-big-play") && on); }); }
  async function togglePlay() { if (!player) return; if (player.playing) { player.pause(); setPlayLabel(false); } else { setPlayLabel(true); await player.play(); } }

  function drawTracks() {
    const src = $("#ve-src"), pt = $("#ve-phtrack"); if (!src) return;
    src.innerHTML = P.segs.map((s, i) => `<button type="button" class="ve-seg ${s.keep ? "" : "cut"} ${P.sel === i ? "sel" : ""}" data-seg="${i}" style="left:${(s.s / P.duration) * 100}%;width:${((s.e - s.s) / P.duration) * 100}%" title="${E.fmt(s.s)} to ${E.fmt(s.e)}${s.keep ? "" : ` · cut (${s.why || "manual"})`}"></button>`).join("")
      + `<span class="ve-playhead" id="ve-playhead"></span>`;
    pt.innerHTML = P.photos.map((p) => `<div class="ve-phblock" data-ph="${p.id}" style="left:${(p.at / Math.max(1, P.tl.duration)) * 100}%;width:${(p.dur / Math.max(1, P.tl.duration)) * 100}%"><img src="${p.url}" alt=""></div>`).join("");
    draw(player?.out || 0);
  }

  // ---- side panel -------------------------------------------------------------------------------------
  let curTab = "sug";
  function tab(k) {
    curTab = k; root.querySelectorAll("[data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === k)));
    const body = $("#ve-body"); if (!body) return;
    if (k === "sug") body.innerHTML = `${P.asrNote ? `<p class="form-msg">${esc(P.asrNote)}</p>` : ""}
      <p class="muted small">I made a first cut. Here's what changed and what I'd still do.</p>
      <ul class="ve-sug">${P.suggestions.map((s, i) => `<li class="ve-sug-${s.kind}"><span>${s.kind === "done" ? "✓" : s.kind === "cut" ? "✂" : "→"}</span><p>${esc(s.text)}${s.kind === "cut" ? ` <button type="button" class="btn sm" data-apply-cut="${i}">Cut it</button>` : ""}</p></li>`).join("")}</ul>`;
    if (k === "cap") body.innerHTML = `<div class="ve-row"><label>Style <select class="in" data-opt="style">${[["one", "One word at a time"], ["three", "Short phrases"], ["classic", "Classic subtitles"]].map(([v, l]) => `<option value="${v}" ${P.opts.style === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label class="ve-check"><input type="checkbox" data-opt="captions" ${P.opts.captions ? "checked" : ""}> Show captions</label></div>
      <p class="muted small">Click a time to jump there. Fix any word; tick ★ to put it in a highlight box.</p>
      <div class="ve-caps">${P.captions.filter((c) => E.srcToOut(P.tl, c.s) != null).map((c) => `<div class="ve-cap" data-cap="${c.id}"><button type="button" class="ve-cap-t" data-jump="${c.s}">${E.fmt(E.srcToOut(P.tl, c.s) || 0)}</button><input class="in" value="${esc(c.text)}" data-captext="${c.id}"><button type="button" class="ve-star ${c.key ? "on" : ""}" data-capkey="${c.id}" title="Highlight box">★</button><button type="button" class="ve-x" data-capdel="${c.id}" aria-label="Delete caption">×</button></div>`).join("") || `<p class="muted">No captions.</p>`}</div>`;
    if (k === "ph") body.innerHTML = `<label class="ve-photos-pick sm"><input type="file" accept="image/*" multiple data-addph hidden><b>＋ Add photos</b></label>
      <div class="ve-phlist">${P.photos.map((p) => `<div class="ve-ph"><img src="${p.url}" alt=""><div><b>${esc(p.name)}</b>${p.because ? `<span class="muted small">where you say “${esc(p.because)}”</span>` : ""}
        <div class="ve-row"><label>At <input class="in" type="number" step="0.1" min="0" value="${p.at.toFixed(1)}" data-phat="${p.id}"> s</label><label>For <input class="in" type="number" step="0.1" min="0.5" max="8" value="${p.dur.toFixed(1)}" data-phdur="${p.id}"> s</label></div>
        <div class="ve-row"><select class="in" data-phmode="${p.id}"><option value="full" ${p.mode === "full" ? "selected" : ""}>Full screen</option><option value="card" ${p.mode === "card" ? "selected" : ""}>Card over the video</option></select><button type="button" class="btn ghost sm" data-phdel="${p.id}">Remove</button></div></div></div>`).join("") || `<p class="muted">No photos yet. Cutaways every few seconds keep people watching.</p>`}</div>`;
    if (k === "style") body.innerHTML = `
      <label class="ve-field">Hook title (first 3 seconds, top of the screen)<input class="in" data-opt="hookTitle" value="${esc(P.opts.hookTitle)}" maxlength="80" placeholder="e.g. Bose QC at $199: worth it?"></label>
      <div class="ve-field">Accent colour<div class="ve-swatches">${Object.entries(E.ACCENTS).map(([k2, c]) => `<button type="button" data-accent="${k2}" style="--c:${c}" aria-pressed="${P.opts.accent === k2}" title="${k2}"></button>`).join("")}</div></div>
      <label class="ve-field">Verdict on the end card<select class="in" data-opt="verdict"><option value="">None</option>${["BUY", "WAIT", "SKIP"].map((v) => `<option ${P.opts.verdict === v ? "selected" : ""}>${v}</option>`).join("")}</select></label>
      ${[["stats", "Big number callouts (prices, figures)"], ["punch", "Zoom in and out on each cut"], ["progress", "Progress bar at the top"], ["endCard", "End card with @techby_dave"]].map(([k2, l]) => `<label class="ve-check"><input type="checkbox" data-opt="${k2}" ${P.opts[k2] ? "checked" : ""}> ${l}</label>`).join("")}`;
    if (k === "out") {
      const len = P.tl.duration;
      body.innerHTML = `<p class="muted small">${E.fmt(len)} long. Each download renders in real time (a ${E.fmt(len)} video takes about ${E.fmt(len)}). Keep this tab in front while it renders.</p>
      <div class="ve-outs">${PLATFORMS.map((pl) => `<div class="ve-out"><div><b>${pl.name}</b><span class="muted small">${pl.note}</span>${pl.choose ? `<select class="in sm" data-xaspect><option value="9:16">Vertical</option><option value="16:9">Wide</option></select>` : ""}</div>
        <button type="button" class="btn primary sm" data-export="${pl.id}">Download</button></div>`).join("")}</div>
      <div id="ve-prog"></div>`;
    }
  }

  // ---- export --------------------------------------------------------------------------------------------
  let exporting = false;
  async function exportFor(id) {
    if (exporting) { toast("One download at a time.", true); return; }
    const pl = PLATFORMS.find((x) => x.id === id);
    const aspect = pl.choose ? ($("[data-xaspect]")?.value || "9:16") : pl.aspect;
    const key = `${aspect}|${undo[undo.length - 1]}`;
    if (P.exports[key]) return save(P.exports[key], pl);
    const mime = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"].find((m) => window.MediaRecorder?.isTypeSupported?.(m));
    if (!mime) { toast("This browser can't record video. Use Chrome or Edge on a computer.", true); return; }
    exporting = true; player.pause(); setPlayLabel(false);
    const [W, H] = SIZE[aspect];
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H; const cx = cv.getContext("2d");
    const prog = $("#ve-prog");
    const rec = new MediaRecorder(new MediaStream([...cv.captureStream(30).getVideoTracks(), ...player.dest.stream.getAudioTracks()]), { mimeType: mime, videoBitsPerSecond: 14_000_000, audioBitsPerSecond: 192_000 });
    const chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    const old = player.onTime; const oldEnd = player.onEnd;
    player.monitor.gain.value = 0;
    let finished = false;
    player.onTime = (o) => {
      E.drawFrame(cx, W, H, o, P, player.video); old(o);
      if (prog) prog.innerHTML = `<div class="ve-bar"><span style="width:${Math.min(100, (o / P.tl.duration) * 100)}%"></span></div><p class="muted small">Rendering ${pl.name}: ${E.fmt(o)} of ${E.fmt(P.tl.duration)}</p>`;
    };
    player.onEnd = () => { if (!finished) { finished = true; setTimeout(() => rec.state !== "inactive" && rec.stop(), 250); } };
    try {
      await player.seek(0); E.drawFrame(cx, W, H, 0, P, player.video);
      rec.start(250); await player.play(); await done;
      const blob = new Blob(chunks, { type: mime.split(";")[0] });
      P.exports[key] = blob; save(blob, pl);
      if (prog) prog.innerHTML = `<p class="ve-ok">✓ ${esc(pl.name)} version downloaded.</p>${/avc1/.test(mime) ? "" : `<p class="muted small">This browser couldn't save standard MP4 (H.264) video, so the file uses a newer format. If Instagram or TikTok refuses it, render it again in the latest Chrome or Edge.</p>`}`;
    } catch (err) { toast(`Couldn't render: ${err.message}`, true); if (prog) prog.innerHTML = ""; }
    finally { player.onTime = old; player.onEnd = oldEnd; player.monitor.gain.value = 1; exporting = false; }
  }
  function save(blob, pl) {
    const ext = /mp4/.test(blob.type) ? "mp4" : "webm";
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = `techbydave-${P.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40)}-${pl.id}.${ext}`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  }

  // ---- events -----------------------------------------------------------------------------------------------
  root.addEventListener("click", async (e) => {
    if (!P || !$(".ve")) return;
    const t = e.target;
    if (t.closest("[data-play]")) { togglePlay(); return; }
    const tb = t.closest("[data-tab]"); if (tb) { tab(tb.dataset.tab); return; }
    const as = t.closest("[data-aspect]"); if (as) { P.aspect = as.dataset.aspect; root.querySelectorAll("[data-aspect]").forEach((b) => b.setAttribute("aria-checked", String(b === as))); sizeCanvas(); draw(player.out); return; }
    const sg = t.closest("[data-seg]"); if (sg) { P.sel = +sg.dataset.seg; const s = P.segs[P.sel]; drawTracks(); if (s.keep) await player.seek(E.srcToOut(P.tl, s.s + 0.001) ?? player.out); return; }
    if (t.closest("[data-split]")) { const at = E.outToSrc(P.tl, player.out).t; P.segs = E.splitAt(P.segs, at); snapshot(); retime(); drawTracks(); toast("Split."); return; }
    if (t.closest("[data-toggle-cut]")) { toggleSel(); return; }
    if (t.closest("[data-undo]")) { doUndo(); return; }
    const ap = t.closest("[data-apply-cut]");
    if (ap) { const s = P.suggestions[+ap.dataset.applyCut]; P.segs = E.applyCut(P.segs, s.s, s.e, "retake"); snapshot(); retime(); refreshSuggestions(); drawTracks(); tab("sug"); toast("Cut the first take."); return; }
    const jm = t.closest("[data-jump]"); if (jm) { await player.seek(E.srcToOut(P.tl, +jm.dataset.jump) ?? 0); return; }
    const ck = t.closest("[data-capkey]"); if (ck) { const c = P.captions.find((x) => x.id === ck.dataset.capkey); c.key = !c.key; ck.classList.toggle("on", c.key); snapshot(); draw(player.out); return; }
    const cd = t.closest("[data-capdel]"); if (cd) { P.captions = P.captions.filter((x) => x.id !== cd.dataset.capdel); snapshot(); tab("cap"); draw(player.out); return; }
    const ac = t.closest("[data-accent]"); if (ac) { P.opts.accent = ac.dataset.accent; snapshot(); tab("style"); draw(player.out); return; }
    const pd = t.closest("[data-phdel]"); if (pd) { P.photos = P.photos.filter((p) => p.id !== pd.dataset.phdel); snapshot(); refreshSuggestions(); tab("ph"); drawTracks(); return; }
    const ex = t.closest("[data-export]"); if (ex) { exportFor(ex.dataset.export); return; }
    const tr = t.closest("#ve-src"); if (tr && !sg) { const r = tr.getBoundingClientRect(); const at = ((e.clientX - r.left) / r.width) * P.duration; const o = E.srcToOut(P.tl, at); if (o != null) await player.seek(o); }
  });
  function toggleSel() {
    if (P.sel == null) { toast("Click a clip on the timeline first.", true); return; }
    const s = P.segs[P.sel]; s.keep = !s.keep; if (!s.keep) s.why = "manual";
    if (!P.segs.some((x) => x.keep)) { s.keep = true; toast("Keep at least one clip.", true); return; }
    snapshot(); retime(); drawTracks(); player.seek(Math.min(player.out, P.tl.duration - 0.01));
  }
  root.addEventListener("change", async (e) => {
    if (!P || !$(".ve")) return;
    const t = e.target;
    if (t.dataset.opt) {
      const k = t.dataset.opt; P.opts[k] = t.type === "checkbox" ? t.checked : t.value;
      if (k === "style") P.captions = E.buildCaptions(P.words, { style: P.opts.style, keywords: P.keywords });
      if (k === "punch") retime();
      snapshot(); draw(player.out); if (k === "style") tab("cap");
    }
    if (t.dataset.captext) { const c = P.captions.find((x) => x.id === t.dataset.captext); c.text = t.value; snapshot(); draw(player.out); }
    if (t.dataset.phat || t.dataset.phdur) { const p = P.photos.find((x) => x.id === (t.dataset.phat || t.dataset.phdur)); if (t.dataset.phat) p.at = Math.max(0, +t.value || 0); else p.dur = Math.min(8, Math.max(0.5, +t.value || 2)); snapshot(); drawTracks(); }
    if (t.dataset.phmode) { const p = P.photos.find((x) => x.id === t.dataset.phmode); p.mode = t.value; snapshot(); draw(player.out); }
    if (t.matches("[data-addph]") && t.files.length) { await addPhotos([...t.files]); tab("ph"); drawTracks(); }
  });
  root.addEventListener("input", (e) => { const t = e.target; if (P && t.dataset.opt === "hookTitle") { P.opts.hookTitle = t.value; draw(player.out); } });
  // Drag photos along the timeline
  root.addEventListener("pointerdown", (e) => {
    const b = e.target.closest("[data-ph]"); if (!b || !P) return;
    const p = P.photos.find((x) => x.id === b.dataset.ph), track = $("#ve-phtrack").getBoundingClientRect(), x0 = e.clientX, at0 = p.at;
    b.setPointerCapture(e.pointerId);
    const move = (ev) => { p.at = Math.max(0, Math.min(P.tl.duration - p.dur, at0 + ((ev.clientX - x0) / track.width) * P.tl.duration)); b.style.left = `${(p.at / P.tl.duration) * 100}%`; };
    const up = () => { b.removeEventListener("pointermove", move); b.removeEventListener("pointerup", up); snapshot(); player.seek(p.at + 0.3); if (curTab === "ph") tab("ph"); };
    b.addEventListener("pointermove", move); b.addEventListener("pointerup", up);
  });
  document.addEventListener("keydown", (e) => {
    if (!P || !$(".ve") || root.closest("[hidden]") || /input|textarea|select/i.test(e.target.tagName)) return;
    if (e.key === " ") { e.preventDefault(); togglePlay(); }
    else if (e.key.toLowerCase() === "s" && !e.ctrlKey && !e.metaKey) $("[data-split]")?.click();
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); toggleSel(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); doUndo(); }
    else if (e.key === "ArrowRight") player.seek(player.out + 1);
    else if (e.key === "ArrowLeft") player.seek(player.out - 1);
  });

  function renderAll() { drawTracks(); tab(curTab); }
  start();
  return { reset: start, onShow: () => { if (!P) start(); }, _project: () => P };
}

export const VEDIT_CSS = `
.ve-start{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:18px}
@media (max-width:900px){.ve-start{grid-template-columns:1fr}}
.ve-drop{display:grid;place-items:center;gap:10px;text-align:center;padding:60px 24px;border:2px dashed var(--line-2);border-radius:22px;background:var(--panel);cursor:pointer}
.ve-drop.over{border-color:var(--beacon);background:color-mix(in srgb,var(--beacon) 8%,var(--panel))}
.ve-drop svg{width:44px;height:44px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round;color:var(--mute)}
.ve-drop b{font-size:1.25rem}.ve-drop span:not(.btn){color:var(--mute);max-width:420px}
.ve-start-side{display:grid;gap:12px;align-content:start}
.ve-photos-pick{display:grid;gap:4px;padding:18px;border:1.5px dashed var(--line-2);border-radius:16px;cursor:pointer;background:var(--panel)}
.ve-photos-pick span{color:var(--mute);font-size:.86rem}
.ve-photos-pick.sm{padding:12px;text-align:center}
.ve-ph0{margin:0;padding-left:18px;font-size:.86rem}
.ve-script-note{padding:12px 14px;border-radius:12px;background:var(--panel-2);font-size:.88rem}
.ve-work{max-width:560px;margin:30px auto;padding:26px;border-radius:20px;background:var(--panel);border:1px solid var(--line)}
.ve-work h3{margin:0 0 14px}
.ve-work ol{margin:0 0 12px;padding-left:22px;display:grid;gap:10px}
.ve-work li{color:var(--mute)}.ve-work li.on{color:var(--ink);font-weight:700}.ve-work li.done{color:var(--good)}
.ve-work li span{display:block;font-weight:500;font-size:.85rem;color:var(--mute);margin-top:2px}
.ve{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:18px;align-items:start}
@media (max-width:1100px){.ve{grid-template-columns:1fr}}
.ve-stage{position:relative;margin:0 auto;width:min(100%,400px);aspect-ratio:9/16;background:#000;border-radius:18px;overflow:hidden}
.ve-stage.wide{width:100%;max-width:820px;aspect-ratio:16/9}
.ve-stage canvas{width:100%;height:100%;display:block}
.ve-big-play{position:absolute;inset:0;margin:auto;width:76px;height:76px;border-radius:50%;border:0;background:rgba(255,255,255,.9);color:#0a1124;font-size:28px;cursor:pointer}
.ve-big-play.hide{display:none}
.ve-controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0}
.ve-controls .spacer{flex:1}
.ve-time{font-variant-numeric:tabular-nums;font-weight:700;font-size:.9rem}
.ve-tl{display:grid;gap:6px;padding:12px;border:1px solid var(--line);border-radius:16px;background:var(--panel)}
.ve-track-label{font-size:.78rem;font-weight:800;letter-spacing:.03em;text-transform:uppercase;color:var(--mute)}
.ve-track-label .muted{text-transform:none;letter-spacing:0;font-weight:500}
.ve-track{position:relative;height:44px;border-radius:10px;background:var(--panel-2);overflow:hidden}
.ve-seg{position:absolute;top:4px;bottom:4px;border:0;border-radius:6px;background:color-mix(in srgb,var(--beacon) 55%,#1d4ed8);cursor:pointer;box-shadow:inset -1px 0 0 rgba(0,0,0,.25)}
.ve-seg.cut{background:repeating-linear-gradient(45deg,rgba(127,127,127,.25) 0 6px,rgba(127,127,127,.12) 6px 12px)}
.ve-seg.sel{outline:2px solid var(--ink);outline-offset:-2px}
.ve-playhead{position:absolute;top:0;bottom:0;width:2px;background:#ef5a5a;pointer-events:none}
.ve-phtrack{height:52px}
.ve-phblock{position:absolute;top:4px;bottom:4px;min-width:26px;border-radius:6px;overflow:hidden;cursor:grab;box-shadow:0 0 0 2px var(--bg)}
.ve-phblock img{width:100%;height:100%;object-fit:cover;pointer-events:none}
.ve-panel{border:1px solid var(--line);border-radius:18px;background:var(--panel);overflow:hidden;position:sticky;top:12px;max-height:calc(100vh - 24px);display:flex;flex-direction:column}
.ve-tabs{display:flex;overflow-x:auto;border-bottom:1px solid var(--line)}
.ve-tabs button{flex:1;padding:12px 10px;border:0;background:none;font:700 .82rem/1 var(--body);color:var(--mute);cursor:pointer;white-space:nowrap;border-bottom:2px solid transparent}
.ve-tabs button[aria-selected=true]{color:var(--ink);border-bottom-color:var(--ink)}
.ve-tabbody{padding:14px;overflow:auto;display:grid;gap:10px;align-content:start}
.ve-sug{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.ve-sug li{display:grid;grid-template-columns:22px 1fr;gap:8px;padding:10px 12px;border-radius:12px;background:var(--panel-2);font-size:.88rem}
.ve-sug li p{margin:0;line-height:1.45}
.ve-sug-done span{color:var(--good);font-weight:800}.ve-sug-cut span{color:var(--bad)}.ve-sug-tip span{color:var(--beacon);font-weight:800}
.ve-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.ve-row label{display:inline-flex;gap:6px;align-items:center;font-size:.86rem;font-weight:600}
.ve-row .in{width:auto}
.ve-row input[type=number]{width:72px}
.ve-check{display:flex;gap:8px;align-items:center;font-size:.88rem;font-weight:600}
.ve-check input{width:auto;margin:0}
.ve-field{display:grid;gap:6px;font-size:.86rem;font-weight:700}
.ve-caps{display:grid;gap:6px}
.ve-cap{display:grid;grid-template-columns:48px 1fr 30px 26px;gap:6px;align-items:center}
.ve-cap .in{padding:7px 9px;font-size:.88rem}
.ve-cap-t{border:0;background:none;color:var(--mute);font-variant-numeric:tabular-nums;cursor:pointer;font-size:.8rem}
.ve-star,.ve-x{border:0;background:none;cursor:pointer;color:var(--mute);font-size:1rem}
.ve-star.on{color:#d4a20f}
.ve-phlist{display:grid;gap:10px}
.ve-ph{display:grid;grid-template-columns:76px 1fr;gap:10px;padding:10px;border:1px solid var(--line);border-radius:12px}
.ve-ph img{width:76px;height:76px;object-fit:cover;border-radius:8px}
.ve-ph > div{display:grid;gap:6px;min-width:0}
.ve-ph b{font-size:.86rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ve-swatches{display:flex;gap:8px}
.ve-swatches button{width:32px;height:32px;border-radius:50%;border:2px solid var(--line);background:var(--c);cursor:pointer}
.ve-swatches button[aria-pressed=true]{box-shadow:0 0 0 3px var(--ink)}
.ve-outs{display:grid;gap:8px}
.ve-out{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:12px;border:1px solid var(--line);border-radius:12px}
.ve-out > div{display:grid;gap:3px}
.ve-out .in.sm{width:auto;padding:4px 8px;font-size:.8rem;margin-top:4px}
.ve-bar{height:8px;border-radius:9px;background:var(--panel-2);overflow:hidden;margin-top:8px}
.ve-bar span{display:block;height:100%;background:var(--good)}
.ve-ok{color:var(--good);font-weight:700}
`;
