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

test("점수표: 내가 한 말·놓친 항목만 버튼, 걸린 시간 막대", async () => {
  const { timingHtml } = await import("../docs/evalView.js");
  const rows = {
    rows: [
      { section: "병력청취", key: "intro", label: "도입", mark: "O", got: 5, pts: 5 },
      { section: "병력청취", key: "ice", label: "ICE", mark: "X", got: 0, pts: 6 },
      { section: "병력청취", subtotal: true, got: 5, pts: 11 },
    ],
  };
  const h = scoreTableHtml(rows, [], { intro: { quotes: ["저는 <의사>입니다"] }, ice: { quotes: [], note: "질문 3개" } });
  assert.match(h, /<tr class="item full">/);
  assert.match(h, /내가 한 말<\/span> <q>저는 &lt;의사&gt;입니다<\/q>/);
  assert.match(h, /질문 3개/);
  assert.match(h, /놓친 항목만 \(1\)/);
  assert.doesNotMatch(scoreTableHtml(rows, []), /내가 한 말/);
  assert.equal(timingHtml(null), "");
  assert.match(timingHtml({ history: 402, pe: 159, close: 132, total: 693, hasPE: true }), /병력청취 <b>6분 42초<\/b>.*합계 11분 33초|합계 11분 33초[\s\S]*병력청취 <b>6분 42초<\/b>/);
});

test("결과 창: 걸린 시간 줄은 채점문에서 빼고 막대로 그린다", () => {
  const line = "걸린 시간: 병력청취 1분 (합계 1분, 환자 답을 기다린 시간 제외)";
  const h = evalCardHtml({
    record: { total: 80, grade: "양호" },
    mdText: `${line}\n\n총평: 좋음`,
    topic: "두통",
    scored: null,
    nextHtml: "",
    records: null,
    canStudy: false,
    timing: { history: 60, pe: 0, close: 0, total: 60, hasPE: false },
  });
  assert.match(h, /영역별 걸린 시간/);
  assert.doesNotMatch(h, /걸린 시간: 병력청취/);
  // timing 이 없으면(예전 화면 흐름) 채점문 그대로
  assert.match(evalCardHtml({ record: {}, mdText: line, scored: null, nextHtml: "" }), /걸린 시간: 병력청취/);
});

test("나쁜 소식 전하기 결과: SPIKES 칸 이름·채점 기준 링크·'필수 내용'·처리 메모 걷기", async () => {
  const { evalCardHtml, reviewHtml, dropMetaNotes } = await import("../docs/evalView.js");
  const { scoreRecord } = await import("../docs/scoring.js");
  const marks = Object.fromEntries(["intro", "hpi", "ice", "redflag", "pmh", "safety", "consent", "vitals", "pe1", "pe2", "rapport", "order", "empathy", "summary", "language", "closing"].map((k) => [k, "O"]));
  Object.assign(marks, { hpi: "△", pmh: "X", consent: "N", vitals: "N", pe1: "N", pe2: "N" });
  const record = { topic: "나쁜 소식 전하기", marks, total: 70, grade: "보통", missedRequired: "호스피스 설명" };
  const scored = scoreRecord(record);
  const md = [
    "1. 도입: O (자기소개)",
    "2. [hpi] A. 준비와 인식 확인 + B. 소식 전달: △ (예고 문장 없이 바로 통보)",
    "3. ICE: O (걱정)",
    "4. [redflag] C. 감정 반응: O (침묵을 기다림)",
    "5. [pmh] D. 시나리오별 핵심 내용: X (호스피스 설명 없음)",
    "진찰 없이 평가가 들어왔으므로 II 항목은 모두 N으로 처리함.",
    "",
    "잘한 점",
    "- 침묵을 기다렸다",
  ].join("\n");
  const html = evalCardHtml({ record, mdText: md, topic: "나쁜 소식 전하기", scored, nextHtml: "", records: null, canStudy: true });
  assert.match(html, /준비·인식 확인과 소식 전달/);
  assert.match(html, /예고 문장 없이 바로 통보/); // 근거는 칸 키로 붙는다
  assert.match(html, /시나리오별 핵심 내용/);
  assert.ok(!/주호소&amp;현병력|주호소&현병력/.test(html));
  assert.match(html, /빠지거나 어긋난 필수 내용:/);
  assert.ok(!/N으로 처리함/.test(html));
  assert.match(html, /data-study="rubric">채점 기준 보기/);
  assert.ok(!/현병력 질문 보기/.test(html));
  // 다른 주제는 그대로
  const r2 = reviewHtml(scoreRecord({ topic: "복통", marks: { ...marks, consent: "O", vitals: "O", pe1: "O", pe2: "O" } }), "복통", true);
  assert.match(r2, /현병력 질문 보기/);
  assert.equal(dropMetaNotes("가\n신체진찰은 해당없음(N)으로 처리\n나"), "가\n나");
  assert.equal(dropMetaNotes("II. 신체진찰 소계"), "II. 신체진찰 소계");
});

test("근거 속 보정 메모는 떼어 '자동 확인' 줄로 (2026-12-11)", async () => {
  const { splitAuditNotes } = await import("../docs/evalView.js");
  assert.deepEqual(splitAuditNotes('걱정: "뇌 문제"; 대화 확인 조정: 생각(원인) 질문 없음'), { text: '걱정: "뇌 문제"', notes: ["생각(원인) 질문 없음"] });
  assert.deepEqual(splitAuditNotes("야간 기침을 확인했다. (대화 확인 조정: 체중 변화 질문 없음)"), { text: "야간 기침을 확인했다.", notes: ["체중 변화 질문 없음"] });
  assert.equal(splitAuditNotes("모두 수행 · 인용한 말이 대화에 없어 뺌").text, "모두 수행");
  assert.deepEqual(splitAuditNotes("지시문 활용"), { text: "지시문 활용", notes: [] });
});
