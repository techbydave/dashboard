// Pure helpers for the dashboard's personal settings and command palette (no DOM, so they can be tested).

export const LOOKS = [["flux", "Studio", "White cards, a black icon rail and soft lavender"], ["midnight", "Midnight glass", "Dark night sky, menu down the side"]];
export const ACCENTS = [["amber", "Amber"], ["sky", "Sky"], ["mint", "Mint"], ["violet", "Violet"], ["rose", "Rose"]];
export const BLOCKS = [["numbers", "Key numbers"], ["week", "This week, Needs you and Up next"], ["growth", "Website visits"], ["platforms", "Platforms"]];
export function normalizePrefs(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  const look = LOOKS.some(([k]) => k === p.look) ? p.look : "flux";
  const accent = ACCENTS.some(([k]) => k === p.accent) ? p.accent : "amber";
  const density = p.density === "compact" ? "compact" : "roomy";
  const seen = new Set();
  const order = (Array.isArray(p.order) ? p.order : []).filter((k) => BLOCKS.some(([b]) => b === k) && !seen.has(k) && seen.add(k));
  for (const [k] of BLOCKS) if (!seen.has(k)) order.push(k);
  const hidden = (Array.isArray(p.hidden) ? p.hidden : []).filter((k) => BLOCKS.some(([b]) => b === k));
  return { look, accent, density, order, hidden, focus: p.focus === true };
}
// Every typed word must appear somewhere in the label or group.
export function matchCommands(list, q) {
  const words = String(q || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((c) => { const hay = `${c.label} ${c.group}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
}

