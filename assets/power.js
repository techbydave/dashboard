// Power features and personal settings, layered on top of the dashboard without touching its data code:
//   - Ctrl/Cmd+K command palette: jump to any page or start something new
//   - Keyboard shortcuts: g + letter to go somewhere, N new idea, F focus, comma settings, ? palette
//   - Focus mode: the Overview shows only this week's work
//   - Make it yours: accent color, spacing, and which Overview sections show, in what order
//   - The night sky: a slow field of stars behind the app (dark theme only)
// Everything here is saved on this device (localStorage), like the theme.

import { LOOKS, ACCENTS, BLOCKS, normalizePrefs, matchCommands } from "./prefs.js";

const $ = (s, r = document) => r.querySelector(s);
const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------
const KEY = "tbd-prefs";

let prefs = normalizePrefs((() => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } })());
function save() { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ } }

// Studio is a light look, so it always uses the light colors; Midnight follows your light/dark choice.
function savedTheme() {
  try { const t = localStorage.getItem("tbd-theme"); if (t === "light" || t === "dark") return t; } catch { /* private mode */ }
  return matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}
function applyLook() {
  const root = document.documentElement, flux = prefs.look === "flux";
  if (flux) root.dataset.look = "flux"; else delete root.dataset.look;
  const theme = flux ? "light" : savedTheme();
  if (root.getAttribute("data-theme") !== theme) root.setAttribute("data-theme", theme);
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", flux ? "#ededf0" : theme === "light" ? "#f2f4fa" : "#070a14");
  const label = $("#theme-label"); if (label) label.textContent = theme;
}

function applyPrefs() {
  const root = document.documentElement;
  applyLook();
  if (prefs.accent === "amber") delete root.dataset.accent; else root.dataset.accent = prefs.accent;
  if (prefs.density === "roomy") delete root.dataset.density; else root.dataset.density = prefs.density;
  document.querySelectorAll("#view-overview .ov-block").forEach((el) => {
    el.style.order = String(prefs.order.indexOf(el.dataset.block));
    el.hidden = prefs.hidden.includes(el.dataset.block);
  });
  document.body.classList.toggle("focus-mode", prefs.focus);
  const fb = $("#focus-btn"); if (fb) fb.setAttribute("aria-pressed", String(prefs.focus));
  // Charts size themselves to their box, so let them redraw after a layout change.
  dispatchEvent(new Event("resize"));
}

function setFocus(on) {
  prefs.focus = on; save(); applyPrefs();
  if (on && location.hash && location.hash !== "#overview") location.hash = "#overview";
  toast(on ? "Focus mode on. Only this week's work is showing." : "Focus mode off");
}

function toast(msg) {
  const t = $("#toast"); if (!t) return;
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 2200);
}

// ---------------------------------------------------------------------------
// Commands (used by the palette and by shortcuts)
// ---------------------------------------------------------------------------
const PAGES = [
  ["overview", "Overview", "G O"], ["ask", "Dave AI", "G A"], ["mail", "Mail", "G M"], ["calendar", "Calendar", "G C"], ["ideas", "Ideas", "G I"],
  ["post", "Post to socials", "G P"], ["notes", "Notes", "G N"], ["search", "Google Search", "G S"], ["deals", "Brand deals", "G D"],
  ["webcreator", "Brass Awning", "G W"], ["learn", "Learn to code", "G L"], ["routine", "Growth routine", "G R"],
];
// Clicking a stand-in button reuses the dashboard's own handlers for these actions.
function press(attrs) {
  const b = document.createElement("button"); b.type = "button"; b.hidden = true;
  for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
  document.body.append(b); b.click(); b.remove();
}
const go = (view) => { location.hash = "#" + view; };
function newNote() {
  go("notes");
  let tries = 0; const t = setInterval(() => { const b = $("#notes-new"); if (b || ++tries > 20) { clearInterval(t); b?.click(); } }, 60);
}

function newEmail() {
  go("mail");
  let tries = 0; const t = setInterval(() => { const b = $("#mail-compose"); if (b || ++tries > 20) { clearInterval(t); b?.click(); } }, 80);
}

function commands() {
  return [
    ...PAGES.map(([k, label, keys]) => ({ id: "go-" + k, group: "Go to", label, keys, icon: "→", run: () => go(k) })),
    { id: "new-idea", group: "Create", label: "New idea", keys: "N", icon: "+", run: () => press({ "data-new-idea": "" }) },
    { id: "new-deal", group: "Create", label: "New brand deal", icon: "+", run: () => { go("deals"); setTimeout(() => press({ "data-new-deal": "" }), 80); } },
    { id: "new-note", group: "Create", label: "New note", icon: "+", run: newNote },
    { id: "new-email", group: "Create", label: "Write an email", icon: "+", run: newEmail },
    { id: "checkin", group: "Create", label: "Weekly check-in", keys: "C", icon: "+", run: () => press({ "data-open": "checkin" }) },
    { id: "focus", group: "Dashboard", label: prefs.focus ? "Turn off Focus mode" : "Turn on Focus mode", keys: "F", icon: "◎", run: () => setFocus(!prefs.focus) },
    ...LOOKS.filter(([k]) => k !== prefs.look).map(([k, label]) => ({ id: "look-" + k, group: "Dashboard", label: `Switch to the ${label} look`, icon: "◐",
      run: () => { prefs.look = k; save(); applyPrefs(); toast(`${label} look`); } })),
    prefs.look === "flux" ? null : { id: "theme", group: "Dashboard", label: document.documentElement.dataset.theme === "light" ? "Switch to dark mode" : "Switch to light mode", keys: "T", icon: "◐", run: () => $("#theme-toggle")?.click() },
    { id: "settings", group: "Dashboard", label: "Customize dashboard", keys: ",", icon: "⚙", run: openSettings },
    ...ACCENTS.filter(([k]) => k !== prefs.accent).map(([k, label]) => ({ id: "accent-" + k, group: "Dashboard", label: `Accent color: ${label}`, icon: "●", accent: k,
      run: () => { prefs.accent = k; save(); applyPrefs(); toast(`Accent color: ${label}`); } })),
  ].filter(Boolean);
}

// ---------------------------------------------------------------------------
// Command palette
// ---------------------------------------------------------------------------
const pal = document.createElement("dialog");
pal.className = "palette"; pal.setAttribute("aria-label", "Search or jump");
pal.innerHTML = `
  <div class="pal-in"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <input id="pal-q" type="text" placeholder="Search pages and actions" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list"><kbd>Esc</kbd></div>
  <div class="pal-list" id="pal-list" role="listbox"></div>
  <p class="pal-foot muted small"><span><kbd>↑</kbd><kbd>↓</kbd> to move</span><span><kbd>Enter</kbd> to open</span><span><kbd>G</kbd> then a letter jumps to a page</span></p>`;
document.body.append(pal);
let shown = [], sel = 0;
function drawPalette() {
  shown = matchCommands(commands(), $("#pal-q", pal).value);
  sel = Math.min(sel, Math.max(0, shown.length - 1));
  let last = "";
  $("#pal-list", pal).innerHTML = shown.length ? shown.map((c, i) => {
    const head = c.group !== last ? `<p class="pal-group">${esc(c.group)}</p>` : ""; last = c.group;
    return `${head}<button type="button" class="pal-item${i === sel ? " on" : ""}" role="option" aria-selected="${i === sel}" data-i="${i}" id="pal-${i}">
      <span class="pal-ic${c.accent ? " sw-" + c.accent : ""}" aria-hidden="true">${c.accent ? "" : esc(c.icon)}</span><span class="pal-label">${esc(c.label)}</span>${c.keys ? `<kbd>${esc(c.keys)}</kbd>` : ""}</button>`;
  }).join("") : `<p class="pal-empty muted">Nothing matches. Try a page name like “calendar”, or “new”.</p>`;
  $("#pal-q", pal).setAttribute("aria-activedescendant", shown.length ? "pal-" + sel : "");
  $(".pal-item.on", pal)?.scrollIntoView({ block: "nearest" });
}
export function openPalette() {
  if (pal.open) return;
  document.querySelectorAll("dialog[open]").forEach((d) => d !== pal && d.close());
  $("#pal-q", pal).value = ""; sel = 0; drawPalette(); pal.showModal(); $("#pal-q", pal).focus();
}
function runSel(i = sel) { const c = shown[i]; if (!c) return; pal.close(); setTimeout(c.run, 10); }
$("#pal-q", pal).addEventListener("input", () => { sel = 0; drawPalette(); });
pal.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); sel = (sel + 1) % Math.max(1, shown.length); drawPalette(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); sel = (sel - 1 + shown.length) % Math.max(1, shown.length); drawPalette(); }
  else if (e.key === "Enter") { e.preventDefault(); runSel(); }
});
pal.addEventListener("click", (e) => {
  const it = e.target.closest(".pal-item"); if (it) return runSel(Number(it.dataset.i));
  if (e.target === pal) pal.close();
});
pal.addEventListener("mousemove", (e) => { const it = e.target.closest(".pal-item"); if (it && Number(it.dataset.i) !== sel) { sel = Number(it.dataset.i); drawPalette(); } });

// ---------------------------------------------------------------------------
// Make it yours
// ---------------------------------------------------------------------------
const set = document.createElement("dialog");
set.className = "sheet settings-sheet"; set.setAttribute("aria-labelledby", "set-title");
document.body.append(set);
function drawSettings() {
  set.innerHTML = `
    <div class="sheet-head"><h2 id="set-title">Make it yours</h2><button class="icon-btn" type="button" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>
    <p class="muted small set-note">Saved on this device.</p>
    <h3 class="set-h">Look</h3>
    <div class="looks" role="radiogroup" aria-label="Look">${LOOKS.map(([k, label, desc]) =>
      `<button type="button" role="radio" class="look-pick look-${k}" aria-checked="${prefs.look === k}" data-look="${k}"><i aria-hidden="true"></i><b>${label}</b><span class="muted small">${desc}</span></button>`).join("")}</div>
    <h3 class="set-h">Accent color</h3>
    <div class="swatches" role="radiogroup" aria-label="Accent color">${ACCENTS.map(([k, label]) =>
      `<button type="button" role="radio" class="swatch sw-${k}" aria-checked="${prefs.accent === k}" data-accent="${k}"><i aria-hidden="true"></i>${label}</button>`).join("")}</div>
    <h3 class="set-h">Spacing</h3>
    <div class="seg" role="radiogroup" aria-label="Spacing">${[["roomy", "Roomy"], ["compact", "Compact"]].map(([k, label]) =>
      `<button type="button" role="radio" aria-checked="${prefs.density === k}" data-density="${k}">${label}</button>`).join("")}</div>
    <h3 class="set-h">Overview sections</h3>
    <p class="muted small set-note">Show or hide each section and move it up or down.</p>
    <ol class="blocks">${prefs.order.map((k, i) => {
      const label = BLOCKS.find(([b]) => b === k)[1], on = !prefs.hidden.includes(k);
      return `<li class="block-row${on ? "" : " off"}"><label class="block-on"><input type="checkbox" data-show="${k}" ${on ? "checked" : ""}> ${esc(label)}</label>
        <button class="icon-btn" type="button" data-move="${k}" data-dir="-1" aria-label="Move ${esc(label)} up" ${i === 0 ? "disabled" : ""}><svg viewBox="0 0 24 24"><path d="m18 15-6-6-6 6"/></svg></button>
        <button class="icon-btn" type="button" data-move="${k}" data-dir="1" aria-label="Move ${esc(label)} down" ${i === prefs.order.length - 1 ? "disabled" : ""}><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg></button></li>`;
    }).join("")}</ol>
    <label class="focus-row"><input type="checkbox" data-focus ${prefs.focus ? "checked" : ""}> <span><b>Focus mode</b><span class="muted small">The Overview shows only this week's work. Press F to switch it anytime.</span></span></label>
    <div class="sheet-actions"><button class="btn ghost sm" type="button" data-reset>Reset to default</button><span class="spacer"></span><button class="btn primary" type="button" data-close>Done</button></div>`;
}
export function openSettings() {
  document.querySelectorAll("dialog[open]").forEach((d) => d !== set && d.close());
  drawSettings(); set.showModal();
}
set.addEventListener("click", (e) => {
  const t = e.target;
  if (t === set || t.closest("[data-close]")) return set.close();
  const a = t.closest("[data-accent]"); if (a) { prefs.accent = a.dataset.accent; }
  const d = t.closest("[data-density]"); if (d) { prefs.density = d.dataset.density; }
  const lk = t.closest("[data-look]"); if (lk) { prefs.look = lk.dataset.look; }
  const m = t.closest("[data-move]");
  if (m) { const i = prefs.order.indexOf(m.dataset.move), j = i + Number(m.dataset.dir); if (j >= 0 && j < prefs.order.length) [prefs.order[i], prefs.order[j]] = [prefs.order[j], prefs.order[i]]; }
  if (t.closest("[data-reset]")) { prefs = normalizePrefs({}); toast("Back to the default look"); }
  if (a || d || m || lk || t.closest("[data-reset]")) { save(); applyPrefs(); const f = document.activeElement?.getAttribute?.("data-move"); drawSettings(); if (m) set.querySelector(`[data-move="${f}"][data-dir="${m.dataset.dir}"]`)?.focus(); }
});
set.addEventListener("change", (e) => {
  const s = e.target.closest("[data-show]");
  if (s) { prefs.hidden = s.checked ? prefs.hidden.filter((k) => k !== s.dataset.show) : [...prefs.hidden, s.dataset.show]; save(); applyPrefs(); s.closest(".block-row").classList.toggle("off", !s.checked); }
  if (e.target.matches("[data-focus]")) { prefs.focus = e.target.checked; save(); applyPrefs(); }
});

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------
const GO = Object.fromEntries(PAGES.map(([k, , keys]) => [keys.slice(-1).toLowerCase(), k]));
let gAt = 0;
const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); return pal.open ? pal.close() : openPalette(); }
  if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target) || document.querySelector("dialog[open]") || $("#app")?.hidden) return;
  const k = e.key.toLowerCase();
  if (Date.now() - gAt < 1200 && GO[k]) { gAt = 0; e.preventDefault(); return go(GO[k]); }
  if (k === "g") { gAt = Date.now(); return; }
  if (k === "?" || k === "/") { e.preventDefault(); return openPalette(); }
  if (k === "f") return setFocus(!prefs.focus);
  if (k === ",") return openSettings();
  if (k === "n") return press({ "data-new-idea": "" });
  if (k === "c") return press({ "data-open": "checkin" });
  if (k === "t") { if (prefs.look === "flux") return toast("Brass is a light look. Switch to Midnight in Customize for dark mode."); return $("#theme-toggle")?.click(); }
});
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-palette]")) { e.preventDefault(); openPalette(); }
  else if (e.target.closest("[data-settings]")) { e.preventDefault(); openSettings(); }
  else if (e.target.closest("#focus-btn")) setFocus(!prefs.focus);
  else if (e.target.closest("[data-focus-exit]")) setFocus(false);
});

// ---------------------------------------------------------------------------
// Night sky: a few hundred faint stars that twinkle and drift very slowly (dark theme only)
// ---------------------------------------------------------------------------
function sky() {
  const cv = $("#sky"); if (!cv) return;
  const ctx = cv.getContext("2d"), dpr = Math.min(2, devicePixelRatio || 1);
  let stars = [], raf = 0, last = 0;
  function seed() {
    cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
    const n = Math.round(Math.min(260, (innerWidth * innerHeight) / 7000));
    stars = Array.from({ length: n }, () => ({ x: Math.random(), y: Math.random(), r: Math.random() ** 3 * 1.4 + .3, p: Math.random() * 6.28, s: .4 + Math.random() * 1.2, d: .002 + Math.random() * .006 }));
  }
  function draw(now) {
    raf = 0;
    const dark = document.documentElement.dataset.theme !== "light";
    ctx.clearRect(0, 0, cv.width, cv.height);
    if (dark) {
      const t = now / 1000;
      for (const s of stars) {
        const a = REDUCED ? .55 : .35 + .4 * Math.sin(t * s.s + s.p) ** 2;
        const x = ((s.x + (REDUCED ? 0 : t * s.d * .01)) % 1) * cv.width, y = s.y * cv.height;
        ctx.globalAlpha = a; ctx.fillStyle = s.r > 1.2 ? "#ffe2b0" : "#dfe8ff";
        ctx.beginPath(); ctx.arc(x, y, s.r * dpr, 0, 6.283); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    if (!REDUCED && dark && !document.hidden) schedule();
  }
  // About 24 frames a second is plenty for a twinkle and keeps the fan quiet.
  function schedule() { raf = requestAnimationFrame((n) => { if (n - last < 40) return schedule(); last = n; draw(n); }); }
  seed(); draw(performance.now());
  addEventListener("resize", () => { seed(); if (!raf) draw(performance.now()); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !raf) draw(performance.now()); });
  new MutationObserver(() => { if (!raf) draw(performance.now()); }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
}

// Focus mode pill on the Overview
const pill = document.createElement("div");
pill.className = "focus-pill"; pill.innerHTML = `<span>Focus mode: only this week's work is showing.</span><button class="linkish" type="button" data-focus-exit>Show everything</button>`;
$("#view-overview")?.prepend(pill);

applyPrefs();
sky();
