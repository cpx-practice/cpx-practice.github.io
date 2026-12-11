// 내가 생각한 진단(2026-12-11) · 결과 창 보정 메모 정리.  cd cpx-tracker && node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";

// markdown.js 의 escapeHtml 은 document 로 이스케이프한다 — evalView.test.mjs 와 같은 작은 흉내.
globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { dxGuessLines, parseDxGuess, stripDxGuess, guessMatches, dxGuessHtml } = await import("../docs/dxGuess.js");
const { splitAuditNotes, evalCardHtml } = await import("../docs/evalView.js");

test("추정 진단 두 줄을 채점문 앞에 붙이고 다시 읽는다", () => {
  const md = dxGuessLines("  양성 발작성 두위 현훈,  전정신경염 ", "메니에르병") + "\n\n## I. 병력청취";
  assert.deepEqual(parseDxGuess(md), { guess: "양성 발작성 두위 현훈, 전정신경염", actual: "메니에르병" });
  assert.equal(stripDxGuess(md), "## I. 병력청취");
  assert.equal(dxGuessLines("", "메니에르병"), "", "추정이 없으면 줄도 없다");
  assert.equal(dxGuessLines("편두통", ""), "내가 생각한 진단: 편두통", "진단을 모르면(본인 키) 추정만");
});

test("표기가 조금 달라도 겹치는 이름이면 일치, 아니면 단정하지 않는다", () => {
  assert.ok(guessMatches("메니에르 병", "메니에르병(Ménière's disease)"));
  assert.ok(guessMatches("BPPV, 전정신경염", "전정신경염"));
  assert.ok(guessMatches("천식", "기관지천식 급성 악화"));
  assert.ok(!guessMatches("편두통", "긴장형 두통"));
  assert.ok(!guessMatches("병", "메니에르병"), "한 글자는 비교하지 않는다");
  assert.match(dxGuessHtml({ guess: "천식", actual: "기관지천식 급성 악화" }), /일치/);
  assert.ok(!dxGuessHtml({ guess: "<b>천식</b>", actual: "x" }).includes("<b>천식</b>"), "학생 글은 이스케이프한다");
  assert.match(dxGuessHtml({ guess: "편두통", actual: "" }), /임상추론 코칭/);
  assert.equal(dxGuessHtml({ guess: "", actual: "x" }), "");
});

test("결과 창은 추정 상자를 그리고 채점문 본문에는 두 줄을 남기지 않는다", () => {
  const md = dxGuessLines("천식", "기관지천식 급성 악화") + "\n\n잘한 점\n- 좋았다";
  const html = evalCardHtml({ record: { total: 80, grade: "양호" }, mdText: md, topic: "호흡곤란", scored: null, nextHtml: "", records: null, canStudy: false });
  assert.match(html, /iv-dxguess/);
  assert.ok(!html.includes("내가 생각한 진단:"));
});

test("근거 속 보정 메모는 떼어 '자동 확인' 줄로", () => {
  assert.deepEqual(splitAuditNotes('걱정: "뇌 문제"; 대화 확인 조정: 생각(원인) 질문 없음'), { text: '걱정: "뇌 문제"', notes: ["생각(원인) 질문 없음"] });
  assert.deepEqual(splitAuditNotes("야간 기침을 확인했다. (대화 확인 조정: 체중 변화 질문 없음)"), { text: "야간 기침을 확인했다.", notes: ["체중 변화 질문 없음"] });
  assert.deepEqual(splitAuditNotes("모두 수행 · 인용한 말이 대화에 없어 뺌").text, "모두 수행");
  assert.deepEqual(splitAuditNotes("지시문 활용"), { text: "지시문 활용", notes: [] });
});
