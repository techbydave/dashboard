import test from "node:test";
import assert from "node:assert/strict";
import { normalizePrefs, matchCommands, BLOCKS } from "../assets/prefs.js";
import { smoothPath } from "../assets/charts.js";

test("prefs fall back to the default look", () => {
  const p = normalizePrefs(null);
  assert.equal(p.accent, "amber");
  assert.equal(p.density, "roomy");
  assert.deepEqual(p.order, BLOCKS.map(([k]) => k));
  assert.deepEqual(p.hidden, []);
  assert.equal(p.focus, false);
});

test("prefs keep a saved order, drop unknown sections and add new ones at the end", () => {
  const p = normalizePrefs({ accent: "violet", density: "compact", order: ["platforms", "bogus", "week", "platforms"], hidden: ["growth", "nope"], focus: true });
  assert.equal(p.accent, "violet");
  assert.equal(p.density, "compact");
  assert.deepEqual(p.order, ["platforms", "week", "numbers", "growth"]);
  assert.deepEqual(p.hidden, ["growth"]);
  assert.equal(p.focus, true);
  assert.equal(normalizePrefs({ accent: "neon" }).accent, "amber");
});

test("palette search needs every word to match", () => {
  const list = [{ label: "New idea", group: "Create" }, { label: "New brand deal", group: "Create" }, { label: "Brand deals", group: "Go to" }];
  assert.equal(matchCommands(list, "").length, 3);
  assert.deepEqual(matchCommands(list, "new deal").map((c) => c.label), ["New brand deal"]);
  assert.deepEqual(matchCommands(list, "go brand").map((c) => c.label), ["Brand deals"]);
  assert.deepEqual(matchCommands(list, "zzz"), []);
});

test("smooth chart line passes through every point and never overshoots", () => {
  const pts = [[0, 100], [10, 20], [20, 100], [30, 100]];
  const d = smoothPath(pts);
  assert.ok(d.startsWith("M0.0,100.0"));
  for (const [x, y] of pts.slice(1)) assert.ok(d.includes(` ${x.toFixed(1)},${y.toFixed(1)}`));
  const ys = [...d.matchAll(/-?\d+\.\d,(-?\d+\.\d)/g)].map((m) => Number(m[1]));
  assert.ok(Math.min(...ys) >= 20 && Math.max(...ys) <= 100);
  assert.equal(smoothPath([]), "");
});

test("the Flux look is the default and unknown looks fall back to it", () => {
  assert.equal(normalizePrefs(null).look, "flux");
  assert.equal(normalizePrefs({ look: "midnight" }).look, "midnight");
  assert.equal(normalizePrefs({ look: "neon" }).look, "flux");
});
