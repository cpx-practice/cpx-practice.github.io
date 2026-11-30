// 채점 결과 창 HTML(evalView.js).  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";

// markdown.js 의 escapeHtml 은 document 로 이스케이프한다 — 노드에서는 같은 결과를 내는 작은 흉내로 대신한다.
globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { scoreTableHtml, reviewHtml, mockNextHtml, againHtml, evalCardHtml } = await import("../docs/evalView.js");

const scored = {
  rows: [
    { section: "병력청취", label: "주호소&현병력", mark: "△", got: 5, pts: 10 },
    { section: "병력청취", label: "Safety Netting", mark: "O", got: 5, pts: 5 },
    { section: "병력청취", subtotal: true, got: 10, pts: 15 },
  ],
};

test("점수표: 소계·평가 표시·이스케이프", () => {
  const h = scoreTableHtml(scored, []);
  assert.match(h, /병력청취 소계/);
  assert.match(h, /mk-p/);
  assert.match(h, /주호소&amp;현병력/);
  assert.equal(scoreTableHtml(null), "");
});

test("복습: 깎인 항목만 공부 탭으로, 공부 탭이 없거나 무작위면 비운다", () => {
  const h = reviewHtml(scored, "두통", true);
  assert.match(h, /data-study="hpi"/);
  assert.doesNotMatch(h, /data-study="pitfalls"/);
  assert.equal(reviewHtml(scored, "두통", false), "");
  assert.equal(reviewHtml(scored, "무작위", true), "");
});

test("모의고사: 도중엔 다음 문제, 끝나면 평균과 결과", () => {
  assert.match(mockNextHtml({ total: 2, results: [{ topic: "두통", total: 80 }] }), /다음 문제 \(2\/2\)/);
  const end = mockNextHtml({ total: 2, results: [{ topic: "두통", total: 80 }, { topic: "흉통", total: 60 }] });
  assert.match(end, /평균 70점/);
  assert.match(end, /모의고사 끝내기/);
});

test("결과 카드: 점수·같은 주제로 다시·필수 검사 표시", () => {
  const h = evalCardHtml({
    record: { grade: "합격", total: 80, fatal: false },
    mdText: "잘했습니다.",
    topic: "두통",
    scored,
    nextHtml: againHtml("두통", true),
    records: null,
    canStudy: true,
  });
  assert.match(h, /80 \/ 100/);
  assert.match(h, /data-again="두통"/);
  assert.match(h, /케이스: 두통/);
  assert.doesNotMatch(againHtml("두통", false), /data-again="두통"/);
});
