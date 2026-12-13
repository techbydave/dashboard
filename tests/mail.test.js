import test from "node:test";
import assert from "node:assert/strict";
import { parseAddress, formatWhen, mergeThreads, emailDoc, FOLDERS } from "../assets/mail.js";

test("addresses split into a name and an email", () => {
  assert.deepEqual(parseAddress("Ada Lovelace <ada@example.com>"), { name: "Ada Lovelace", email: "ada@example.com" });
  assert.deepEqual(parseAddress('"Smith, Jo" <jo@example.com>'), { name: "Smith, Jo", email: "jo@example.com" });
  assert.deepEqual(parseAddress("<only@example.com>"), { name: "only@example.com", email: "only@example.com" });
  assert.deepEqual(parseAddress("dave@techbydave.com"), { name: "dave", email: "dave@techbydave.com" });
});

test("list times: clock today, date this year, date with year before", () => {
  const now = new Date("2026-12-13T15:00:00");
  assert.match(formatWhen("2026-12-13T09:05:00", now), /9:05\sAM/);
  assert.equal(formatWhen("2026-12-01T09:05:00", now), "Dec 1");
  assert.equal(formatWhen("2025-07-04T09:05:00", now), "Jul 4, 2025");
  assert.equal(formatWhen("not a date", now), "");
});

test("all inboxes merge newest first and keep their inbox", () => {
  const out = mergeThreads([
    { inbox: "a", threads: [{ id: "1", received_at: "2026-12-10T10:00:00Z" }, { id: "2", received_at: "2026-12-01T10:00:00Z" }] },
    { inbox: "b", threads: [{ id: "3", received_at: "2026-12-05T10:00:00Z" }] },
  ]);
  assert.deepEqual(out.map((t) => [t.id, t._inbox]), [["1", "a"], ["3", "b"], ["2", "a"]]);
});

test("email frames block scripts and escape plain text", () => {
  const doc = emailDoc({ text: "<script>alert(1)</script> & hi" });
  assert.ok(!doc.includes("<script>alert"));
  assert.ok(doc.includes("&lt;script&gt;alert(1)&lt;/script&gt; &amp; hi"));
  assert.ok(doc.includes("default-src 'none'"));
  assert.ok(doc.includes('<base target="_blank">'));
  assert.ok(emailDoc({ html: "<p>Hi</p>" }).includes("<p>Hi</p>"));
});

test("folders match Resend's", () => {
  assert.deepEqual(FOLDERS.map(([k]) => k), ["inbox", "sent", "archive", "spam", "trash"]);
});
