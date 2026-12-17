import test from "node:test";
import assert from "node:assert/strict";
import { clientBoard, isClientWork, WC_STAGES, WC_NUMBERS } from "../assets/webcreator.js";

const ideas = [
  { id: "1", title: "Bakery site", platform: "Client", status: "filming", due: "2026-12-10" },
  { id: "2", title: "Dentist lead", platform: "WebCreator", status: "idea", due: null },
  { id: "3", title: "Pixel review", platform: "Blog", status: "idea", due: "2026-12-01" },
  { id: "4", title: "Salon site", platform: "WebCreator", status: "filming", due: "2026-12-03" },
];

test("only WebCreator and Client items count as client work", () => {
  assert.deepEqual(ideas.filter(isClientWork).map((i) => i.id), ["1", "2", "4"]);
  assert.equal(isClientWork(undefined), false);
});

test("client board keeps every stage and sorts by due date", () => {
  const b = clientBoard(ideas);
  assert.deepEqual(b.map((c) => c.key), WC_STAGES.map(([k]) => k));
  assert.deepEqual(b.find((c) => c.key === "filming").items.map((i) => i.id), ["4", "1"]);
  assert.deepEqual(b.find((c) => c.key === "idea").items.map((i) => i.id), ["2"]);
});

test("metric names fit the metrics table (30 characters max)", () => {
  for (const n of WC_NUMBERS) assert.ok(n.metric.length <= 30);
});

import { leadAlert, focus, pipeline, filterLeads, logLine, reachedOut, nextLeadStage, plusDays } from "../assets/webcreator.js";
const T = "2026-12-17";
const leads = [
  { id: "a", name: "Lalibela", stage: "new", priority: "start", position: 1 },
  { id: "b", name: "Xawaash", stage: "new", priority: "start", position: 6 },
  { id: "c", name: "Chris Jerk", stage: "contacted", priority: "start", position: 14, follow_up: "2026-12-15", last_contact: "2026-12-12" },
  { id: "d", name: "Selam", stage: "talking", priority: "next", follow_up: T, value: 900 },
  { id: "e", name: "Afro Continental", stage: "live", priority: "start", value: 1200, paid: true },
  { id: "f", name: "RON", stage: "building", priority: "start", value: 800 },
  { id: "g", name: "Ariam", stage: "new", priority: "later", position: 59 },
  { id: "h", name: "Topaz", stage: "lost", priority: "later", follow_up: "2026-12-01" },
  { id: "i", name: "Hamdi", stage: "contacted", priority: "start", last_contact: "2026-12-10" },
];

test("follow-up alerts: late, today, quiet, and none once closed", () => {
  assert.equal(leadAlert(leads[2], T).level, "late");
  assert.equal(leadAlert(leads[2], T).text, "Follow up: 2 days late");
  assert.equal(leadAlert(leads[3], T).level, "today");
  assert.equal(leadAlert(leads[8], T).level, "quiet");
  assert.equal(leadAlert(leads[7], T), null);
  assert.equal(leadAlert(leads[0], T), null);
});

test("today panel: due first, then who to call next in order", () => {
  const f = focus(leads, T, 2);
  assert.deepEqual(f.due.map((x) => x.l.id), ["c", "d", "i"]);
  assert.deepEqual(f.next.map((l) => l.id), ["a", "b"]);
});

test("pipeline counts and money", () => {
  const p = pipeline(leads);
  assert.equal(p.count.new, 3); assert.equal(p.active, 7); assert.equal(p.clients, 2);
  assert.equal(p.quoted, 1700); assert.equal(p.earned, 1200);
});

test("filter: active hides live and lost, search matches words, due rises to the top", () => {
  assert.deepEqual(filterLeads(leads, {}, T).map((l) => l.id).slice(0, 3), ["c", "d", "i"]);
  assert.ok(!filterLeads(leads, {}, T).some((l) => l.stage === "live" || l.stage === "lost"));
  assert.deepEqual(filterLeads(leads, { stage: "all", q: "jerk" }, T).map((l) => l.id), ["c"]);
  assert.deepEqual(filterLeads(leads, { stage: "new", priority: "later" }, T).map((l) => l.id), ["g"]);
  assert.equal(filterLeads(leads, { stage: "all" }, T).at(-1).id, "h");
});

test("reaching out logs it and books the next follow-up", () => {
  const r = reachedOut(leads[0], T, "Called, no answer");
  assert.equal(r.stage, "contacted"); assert.equal(r.last_contact, T); assert.equal(r.follow_up, plusDays(T, 3));
  assert.equal(r.notes, "Dec 17: Called, no answer");
  assert.equal(logLine("Dec 17: one", "2026-12-18", "two"), "Dec 18: two\nDec 17: one");
  assert.equal(nextLeadStage("talking"), "building"); assert.equal(nextLeadStage("live"), null);
});

import { applyLog } from "../assets/webcreator.js";
test("logging a contact moves the stage forward, never back", () => {
  const a = applyLog(leads[0], T, "no_answer");
  assert.equal(a.stage, "contacted"); assert.equal(a.follow_up, "2026-12-19"); assert.equal(a.notes, "Dec 17: Called, no answer");
  assert.equal(applyLog(leads[0], T, "spoke").stage, "talking");
  assert.equal(applyLog(leads[5], T, "spoke").stage, "building");
  const lost = applyLog(leads[2], T, "lost");
  assert.equal(lost.stage, "lost"); assert.equal(lost.follow_up, null);
});
