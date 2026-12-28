// Writing check for the Blog maker: a small Grammarly-style helper.
// Spelling and grammar come from LanguageTool's free public API (api.languagetool.org, no key; about
// 20 checks a minute per person, so checks wait for a pause in typing). Clarity tips (long sentences,
// filler words, wordy phrases, passive voice) are worked out right here, instantly, with no network.

const LT_URL = "https://api.languagetool.org/v2/check";
const LT_GAP = 3500; // ms between checks, to stay under the free limit

// Wordy phrase -> shorter version
const WORDY = [
  ["in order to", "to"], ["due to the fact that", "because"], ["at this point in time", "now"], ["at the end of the day", ""],
  ["is able to", "can"], ["are able to", "can"], ["a lot of", "many"], ["lots of", "many"], ["in the event that", "if"],
  ["for the purpose of", "for"], ["has the ability to", "can"], ["each and every", "every"], ["the fact that", "that"],
  ["in spite of the fact that", "although"], ["with regard to", "about"], ["in terms of", "for"], ["a number of", "several"],
  ["it is important to note that", ""], ["needless to say", ""], ["first and foremost", "first"], ["end result", "result"],
  ["completely free", "free"], ["absolutely essential", "essential"], ["past history", "history"], ["very unique", "unique"],
];
const FILLERS = ["very", "really", "just", "actually", "basically", "literally", "quite", "totally", "simply", "truly", "pretty much", "kind of", "sort of"];
const PASSIVE = /\b(?:is|are|was|were|be|been|being|gets|got)\s+(?:\w+ly\s+)?(\w+(?:ed|en))\b/gi;
const IRREGULAR_OK = new Set(["open", "seen", "often", "even", "given", "taken", "written", "chosen", "broken", "spoken", "driven", "hidden", "eaten", "fallen", "forgotten", "frozen", "gotten", "proven", "shaken", "stolen", "sworn", "torn", "woken", "worn", "known", "shown", "grown", "thrown", "drawn", "flown", "blown", "sewn", "mown", "done", "gone", "been"]);

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Sentences with their start offsets.
export function sentences(text) {
  const out = [];
  const re = /[^.!?\n]+[.!?]*["')\]]*/g;
  let m;
  while ((m = re.exec(text))) { if (m[0].trim()) out.push({ start: m.index, text: m[0] }); }
  return out;
}

const wordCount = (t) => (String(t).match(/[A-Za-z0-9$€£'’-]+/g) || []).length;

// Instant clarity tips. Each issue: { id, kind: "correctness" | "clarity", offset, length, title, message, replacements }
export function localIssues(text) {
  const out = [];
  const push = (o) => out.push({ id: `${o.rule}:${o.offset}:${o.length}`, ...o });
  for (const s of sentences(text)) {
    const n = wordCount(s.text);
    if (n > 32) {
      const lead = s.text.match(/^\s*/)[0].length;
      push({ rule: "long", kind: "clarity", offset: s.start + lead, length: s.text.trim().length, title: "Long sentence",
        message: `${n} words. Try splitting it in two: readers skim on phones.`, replacements: [] });
    }
  }
  for (const [phrase, better] of WORDY) {
    const re = new RegExp(`\\b${escRe(phrase)}\\b`, "gi");
    let m;
    while ((m = re.exec(text))) push({ rule: "wordy", kind: "clarity", offset: m.index, length: m[0].length, title: "Wordy",
      message: better ? `“${better}” says the same thing.` : "You can cut this phrase.", replacements: [better === "" ? "" : matchCase(m[0], better)] });
  }
  for (const f of FILLERS) {
    const re = new RegExp(`\\b${escRe(f)}\\b\\s?`, "gi");
    let m;
    while ((m = re.exec(text))) push({ rule: "filler", kind: "clarity", offset: m.index, length: m[0].length, title: "Filler word",
      message: `“${m[0].trim()}” rarely adds anything. Cut it, or use a stronger word.`, replacements: [""] });
  }
  let m;
  PASSIVE.lastIndex = 0;
  while ((m = PASSIVE.exec(text))) {
    if (IRREGULAR_OK.has(m[1].toLowerCase()) && !/^(given|taken|written|chosen|shown|known|done)$/i.test(m[1])) continue;
    push({ rule: "passive", kind: "clarity", offset: m.index, length: m[0].length, title: "Passive voice",
      message: "Say who does it (“Sony cut the price”, not “the price was cut”). It reads faster.", replacements: [] });
  }
  const rep = /\b(\w+)\s+\1\b/gi;
  while ((m = rep.exec(text))) if (!/^(that|had|is)$/i.test(m[1])) push({ rule: "repeat", kind: "correctness", offset: m.index, length: m[0].length, title: "Repeated word",
    message: `“${m[1]}” twice in a row.`, replacements: [m[1]] });
  // Drop overlaps: keep the first issue that starts at each spot.
  out.sort((a, b) => a.offset - b.offset || b.length - a.length);
  return out;
}

function matchCase(src, rep) {
  return src[0] === src[0].toUpperCase() ? rep.charAt(0).toUpperCase() + rep.slice(1) : rep;
}

// Flesch reading ease (0 hard .. 100 easy) and a grade level.
export function readability(text) {
  const words = String(text).match(/[A-Za-z]+(?:'[a-z]+)?/g) || [];
  const sents = Math.max(1, sentences(text).length);
  if (!words.length) return null;
  const syl = words.reduce((n, w) => n + syllables(w), 0);
  const ease = 206.835 - 1.015 * (words.length / sents) - 84.6 * (syl / words.length);
  const grade = 0.39 * (words.length / sents) + 11.8 * (syl / words.length) - 15.59;
  return { ease: Math.round(Math.max(0, Math.min(100, ease))), grade: Math.max(1, Math.round(grade)), words: words.length, perSentence: Math.round(words.length / sents) };
}
function syllables(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length <= 3) return 1;
  const v = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "").match(/[aeiouy]{1,2}/g);
  return Math.max(1, v ? v.length : 1);
}

// 0-100, like Grammarly's: fewer issues per word and easier reading score higher.
export function writingScore(text, issues) {
  const r = readability(text);
  if (!r || r.words < 4) return null;
  const weight = issues.reduce((n, i) => n + (i.kind === "correctness" ? 3 : 1.2), 0);
  let score = 100 - (weight * 100) / Math.max(r.words, 40) * 1.5;
  if (r.grade > 11) score -= (r.grade - 11) * 2.5;
  return Math.max(10, Math.min(100, Math.round(score)));
}

// ---- LanguageTool (spelling and grammar) -----------------------------------------------------
let lastCall = 0, queue = Promise.resolve(), pausedUntil = 0;
const IGNORE_RULES = new Set(["WHITESPACE_RULE", "EN_QUOTES", "DASH_RULE", "PUNCTUATION_PARAGRAPH_END", "COMMA_PARENTHESIS_WHITESPACE"]);
const BRAND_WORDS = /^(TechByDave|techbydave|iPhone|iPad|AirPods|AirTag|HomePod|MacBook|PlayStation|DualSense|Pixel|Galaxy|OLED|QLED|ANC|USB-C|Wi-Fi|Bluetooth|Gemini|ChatGPT|Insta360|EcoFlow|TCL|Xiaomi|Nothing|Bose|Sony|Samsung|Anker|Roku|Starlink)$/i;

export function ltCheck(text, language = "en-US") {
  // One request at a time, spaced out, so typing in several boxes never trips the free limit.
  const job = queue.then(async () => {
    if (Date.now() < pausedUntil) throw new Error("paused");
    const wait = lastCall + LT_GAP - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    const body = new URLSearchParams({ text: text.slice(0, 18000), language, enabledOnly: "false", level: "default" });
    const res = await fetch(LT_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
    if (res.status === 429) { pausedUntil = Date.now() + 60_000; throw new Error("paused"); }
    if (!res.ok) throw new Error(`LanguageTool ${res.status}`);
    const data = await res.json();
    return (data.matches || []).filter((m) => !IGNORE_RULES.has(m.rule?.id)).map((m) => {
      const bad = text.substr(m.offset, m.length);
      const spelling = m.rule?.issueType === "misspelling";
      if (spelling && BRAND_WORDS.test(bad)) return null;
      const style = ["style", "locale-violation", "register"].includes(m.rule?.issueType);
      return {
        id: `lt:${m.rule?.id}:${m.offset}:${m.length}`, rule: m.rule?.id, kind: style ? "clarity" : "correctness",
        offset: m.offset, length: m.length,
        title: spelling ? "Spelling" : style ? "Style" : m.rule?.category?.name === "Punctuation" ? "Punctuation" : "Grammar",
        message: m.message, replacements: (m.replacements || []).slice(0, 3).map((r) => r.value),
      };
    }).filter(Boolean);
  });
  queue = job.catch(() => {});
  return job;
}

export const ltPaused = () => Date.now() < pausedUntil;

// Merges both lists, dropping clarity tips that sit on top of a spelling or grammar issue.
export function mergeIssues(lt, local, ignored = new Set()) {
  const all = [...(lt || []), ...local].filter((i) => !ignored.has(keyFor(i)));
  all.sort((a, b) => a.offset - b.offset || (a.kind === "correctness" ? -1 : 1));
  const out = [];
  let end = -1;
  for (const i of all) {
    if (i.offset < end && i.rule !== "long") continue; // overlapping
    out.push(i);
    if (i.rule !== "long") end = i.offset + i.length;
  }
  return out;
}
// Ignoring is remembered by the text that was flagged, so it survives edits elsewhere in the box.
export const keyFor = (i) => `${i.rule}|${i.title}|${i._text ?? ""}`;

// The text with each issue wrapped in a <mark>, for the underline layer behind the textarea.
export function highlightHtml(text, issues) {
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  let html = "", at = 0;
  for (const i of issues.filter((x) => x.rule !== "long")) {
    if (i.offset < at) continue;
    html += esc(text.slice(at, i.offset));
    html += `<mark class="wc-${i.kind}" data-id="${i.id.replace(/"/g, "")}">${esc(text.substr(i.offset, i.length) || " ")}</mark>`;
    at = i.offset + i.length;
  }
  return html + esc(text.slice(at)) + "\n";
}
