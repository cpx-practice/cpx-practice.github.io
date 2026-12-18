// 기록마다 내 메모(docs/myMemo.js)와 놓친 항목 카드 뒷면의 메모.  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { cleanMemo, memoBoxHtml, MEMO_MAX } = await import("../docs/myMemo.js");
const { buildDeck, backHtml } = await import("../docs/flashcards.js");
const { recordToMarkdown } = await import("../docs/export.js");

test("메모는 앞뒤 공백을 떼고 1,000자로 자른다 — 규칙(firestore.rules)과 같은 길이", () => {
  assert.equal(cleanMemo("  ICE 먼저  \r\n"), "ICE 먼저");
  assert.equal(cleanMemo("가".repeat(1200)).length, MEMO_MAX);
  assert.equal(cleanMemo(null), "");
  const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  assert.match(rules, new RegExp(`myMemo\\.size\\(\\) <= ${MEMO_MAX}`));
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['myMemo'\]\)/);
});

test("메모 칸은 글을 이스케이프하고, 저장 전(id 없음)에는 단추를 막는다", () => {
  const html = memoBoxHtml("<b>조심</b>", { id: "r1" });
  assert.match(html, /&lt;b&gt;조심/);
  assert.match(html, /data-memo-id="r1"/);
  assert.doesNotMatch(html, /data-memo-save disabled/);
  assert.match(memoBoxHtml(""), /data-memo-save disabled/);
});

test("놓친 항목 카드 뒷면에 그 면담의 내 메모가 보인다", () => {
  const marks = { intro: "O", hpi: "O", ice: "X", redflag: "O", pmh: "O", safety: "O", consent: "O", vitals: "O", pe1: "O", pe2: "O", rapport: "O", order: "O", empathy: "O", summary: "O", language: "O", closing: "O" };
  const deck = buildDeck([{ id: "a", topic: "두통", createdAt: Date.parse("2026-12-10"), marks, myMemo: "걱정 먼저\n물어보기" }]);
  const card = deck.find((c) => c.key === "ice");
  assert.equal(card.lastMiss.memo, "걱정 먼저\n물어보기");
  assert.match(backHtml(card, {}), /내 메모[^<]*<\/span> 걱정 먼저<br>물어보기/);
  const none = buildDeck([{ id: "b", topic: "두통", createdAt: 1, marks }]).find((c) => c.key === "ice");
  assert.doesNotMatch(backHtml(none, {}), /내 메모/);
});

test(".md 내려받기에 내 메모가 들어간다", () => {
  const md = recordToMarkdown({ topic: "두통", createdAt: Date.parse("2026-12-10"), myMemo: "ICE\n요약" });
  assert.match(md, /- 내 메모: ICE \/ 요약/);
});

test("기록 상세의 빈 메모는 한 줄 단추로 접고, 쓴 메모가 있으면 펼친 채 보인다(2026-12-18)", () => {
  const empty = memoBoxHtml("", { id: "r1", fold: true });
  assert.match(empty, /class="my-memo is-folded"/);
  assert.match(empty, /data-memo-open/);
  const filled = memoBoxHtml("ICE 먼저", { id: "r1", fold: true });
  assert.ok(!/is-folded|data-memo-open/.test(filled));
  assert.ok(!/is-folded/.test(memoBoxHtml("", { id: "r1" })), "결과 창(맨 아래)은 접지 않는다");
});
