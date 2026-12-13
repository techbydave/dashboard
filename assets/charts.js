// Hand-built SVG charts: one series each, thin 2px lines, recessive grid,
// crosshair + tooltip on hover (and arrow keys), table view for accessibility.

const NS = "http://www.w3.org/2000/svg";
const fmtDay = (s, opts) => new Date(s + "T00:00:00Z").toLocaleDateString("en-CA", { timeZone: "UTC", ...opts });

function niceTicks(max, count = 4) {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const top = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = 0; v <= top + 1e-9; v += step) ticks.push(Math.round(v * 100) / 100);
  return ticks;
}
// A gentle curve through every point (Catmull-Rom as cubic Béziers). Control points are clamped to
// the neighbouring values so the line never swings above a peak or below zero.
export function smoothPath(pts) {
  if (!pts.length) return "";
  if (pts.length < 3) return pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join("");
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const lo = Math.min(p1[1], p2[1]), hi = Math.max(p1[1], p2[1]), c = (v) => Math.min(hi, Math.max(lo, v));
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = c(p1[1] + (p2[1] - p0[1]) / 6);
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = c(p2[1] - (p3[1] - p1[1]) / 6);
    d += `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}
const fmtNum = (n) => (n >= 10000 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K` : String(Math.round(n)));

export function areaChart(host, data, { label = "Value", unit = "" } = {}) {
  host.innerHTML = "";
  host.classList.add("chart");
  const W = Math.max(280, host.clientWidth || 600), H = host.clientHeight || 260;
  const pad = { l: 44, r: 14, t: 14, b: 30 };
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
  const max = Math.max(1, ...data.map((d) => d.value));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1];
  const x = (i) => pad.l + (data.length === 1 ? iw / 2 : (i / (data.length - 1)) * iw);
  const y = (v) => pad.t + ih - (v / top) * ih;

  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("width", W); svg.setAttribute("height", H);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `${label}, ${data.length} days. Use the table view for exact numbers.`);
  const gid = "g" + Math.random().toString(36).slice(2, 8);
  let s = `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="var(--series-1)" stop-opacity=".34"/><stop offset="1" stop-color="var(--series-1)" stop-opacity="0"/></linearGradient></defs>`;
  for (const t of ticks) {
    s += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}" class="grid${t === 0 ? " base" : ""}"/>`;
    s += `<text x="${pad.l - 8}" y="${y(t)}" class="ylab" text-anchor="end" dominant-baseline="middle">${fmtNum(t)}</text>`;
  }
  const every = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(iw / 90))));
  data.forEach((d, i) => {
    if (i % every === 0 || i === data.length - 1) {
      if (i !== data.length - 1 && data.length - 1 - i < every * 0.6) return; // keep the last label clear
      s += `<text x="${x(i)}" y="${H - 8}" class="xlab" text-anchor="${i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"}">${fmtDay(d.day, { month: "short", day: "numeric" })}</text>`;
    }
  });
  if (data.length) {
    const line = smoothPath(data.map((d, i) => [x(i), y(d.value)]));
    s += `<path d="${line}L${x(data.length - 1)},${y(0)}L${x(0)},${y(0)}Z" fill="url(#${gid})"/>`;
    s += `<path d="${line}" class="line"/>`;
    const li = data.length - 1;
    s += `<circle cx="${x(li)}" cy="${y(data[li].value)}" r="4" class="end"/>`;
  }
  s += `<g class="hover" visibility="hidden"><line class="cross" y1="${pad.t}" y2="${pad.t + ih}"/><circle r="5" class="dot"/></g>`;
  svg.innerHTML = s;
  host.append(svg);

  const tip = document.createElement("div");
  tip.className = "tip"; tip.hidden = true;
  host.append(tip);
  const hover = svg.querySelector(".hover");
  let idx = data.length - 1;
  function show(i) {
    if (!data.length) return;
    idx = Math.max(0, Math.min(data.length - 1, i));
    const d = data[idx];
    hover.setAttribute("visibility", "visible");
    hover.querySelector(".cross").setAttribute("x1", x(idx)); hover.querySelector(".cross").setAttribute("x2", x(idx));
    const dot = hover.querySelector(".dot"); dot.setAttribute("cx", x(idx)); dot.setAttribute("cy", y(d.value));
    tip.innerHTML = `<span>${fmtDay(d.day, { weekday: "short", month: "short", day: "numeric" })}</span><b>${Math.round(d.value).toLocaleString("en-CA")}${unit}</b>`;
    tip.hidden = false;
    const left = x(idx) / W * host.clientWidth;
    tip.style.left = `${Math.min(host.clientWidth - 8, Math.max(8, left))}px`;
    tip.style.transform = `translate(${left > host.clientWidth * 0.7 ? "-100%" : left < host.clientWidth * 0.3 ? "0" : "-50%"}, 0)`;
  }
  function hide() { hover.setAttribute("visibility", "hidden"); tip.hidden = true; }
  host.onpointermove = (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    show(Math.round(((px - pad.l) / iw) * (data.length - 1)));
  };
  host.onpointerleave = hide;
  host.tabIndex = 0;
  host.onkeydown = (e) => {
    if (e.key === "ArrowLeft") { show(idx - 1); e.preventDefault(); }
    if (e.key === "ArrowRight") { show(idx + 1); e.preventDefault(); }
    if (e.key === "Escape") hide();
  };
  host.onblur = hide;
}

export function sparkline(data, { w = 120, h = 36 } = {}) {
  if (data.length < 2) return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><line x1="2" x2="${w - 2}" y1="${h / 2}" y2="${h / 2}" class="spark-empty"/></svg>`;
  const vals = data.map((d) => d.value);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || 1;
  const x = (i) => 2 + (i / (data.length - 1)) * (w - 8);
  const y = (v) => h - 4 - ((v - lo) / span) * (h - 8);
  const d = data.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  const li = data.length - 1;
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path d="${d}"/><circle cx="${x(li)}" cy="${y(data[li].value)}" r="3"/></svg>`;
}

// Pill bars on pale tracks (the Studio look): the last two weeks; days above average get the second color.
export function bars(data, { w = 200, h = 38, max = 14 } = {}) {
  const pts = data.slice(-max);
  if (pts.length < 2) return `<svg class="spark bars" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><line x1="0" x2="${w}" y1="${h - 1}" y2="${h - 1}" class="spark-empty"/></svg>`;
  const vals = pts.map((d) => Number(d.value) || 0);
  const hi = Math.max(...vals) || 1, avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  const step = w / pts.length, bw = Math.max(2, Math.min(step * 0.56, 11));
  const rects = vals.map((v, i) => {
    const bh = Math.max(h * 0.12, (v / hi) * (h - 2));
    const cls = i === vals.length - 1 ? "now" : v > avg ? "up" : "";
    const x = (i * step + (step - bw) / 2).toFixed(2), r = (bw / 2).toFixed(2);
    return `<rect class="trk" x="${x}" y="0" width="${bw.toFixed(2)}" height="${h}" rx="${r}"/><rect class="${cls}" x="${x}" y="${(h - bh).toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}" rx="${r}"/>`;
  }).join("");
  return `<svg class="spark bars" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${rects}</svg>`;
}

// Half-circle gauge for a 0..1 share, in three colored bands.
export function gauge(share, { label = "", size = 168 } = {}) {
  const v = Math.max(0, Math.min(1, Number(share) || 0));
  const r = 62, cx = 84, cy = 80, len = Math.PI * r;
  const arc = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  const seg = (from, to, cls) => {
    const a = Math.max(0, Math.min(v, to) - from);
    return a > 0 ? `<path class="g-${cls}" d="${arc}" pathLength="1" stroke-dasharray="${a} 1" stroke-dashoffset="${-from}"/>` : "";
  };
  return `<svg class="gauge" viewBox="0 0 168 96" width="${size}" role="img" aria-label="${label} ${Math.round(v * 100)}%">
    <path class="g-track" d="${arc}"/>${seg(0, 0.4, "a")}${seg(0.4, 0.75, "b")}${seg(0.75, 1, "c")}
    <text x="${cx}" y="${cy - 22}" class="g-label">${label}</text><text x="${cx}" y="${cy - 2}" class="g-num">${Math.round(v * 100)}%</text></svg>`;
}

export function tableHTML(data, label) {
  return `<table class="data-table"><thead><tr><th>Day</th><th>${label}</th></tr></thead><tbody>${data.slice().reverse().map((d) =>
    `<tr><td>${fmtDay(d.day, { weekday: "short", month: "short", day: "numeric" })}</td><td>${Math.round(d.value).toLocaleString("en-CA")}</td></tr>`).join("")}</tbody></table>`;
}
