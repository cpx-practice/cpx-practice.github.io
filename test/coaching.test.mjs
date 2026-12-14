// 채점문의 "임상추론 코칭"(coaching.js)과 결과 창 상자.  node --test
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { splitCoaching, coachingHtml } = await import("../docs/coaching.js");
const { evalCardHtml } = await import("../docs/evalView.js");

const EVAL = `잘한 점
- 양팔 혈압 차이를 확인함.

개선점
- "숨이 차지는 않으세요?"

임상추론 코칭
감별진단: 대동맥박리입니다. 급성 관상동맥증후군과 가르려면 "운동할 때 더 아픈가요?"를 물었으면 좋았습니다.
검사: 조영 CT 를 말해 맞았습니다. 심전도·트로포닌도 함께 말하면 좋습니다.
처치·설명: 혈압·맥박을 낮추는 치료와 즉시 입원을
설명했어야 합니다.

대화 확인으로 조정한 항목
- 도입: X → O (자기소개 확인)`;

test("코칭 세 칸을 떼어 내고, 뒤의 조정 항목은 채점문에 남긴다", () => {
  const { rows, rest } = splitCoaching(EVAL);
  assert.deepEqual(rows.map((r) => r.label), ["감별진단", "검사", "처치·설명"]);
  assert.match(rows[2].text, /즉시 입원을 설명했어야 합니다\.$/); // 이어진 줄은 앞 칸에 붙는다
  assert.doesNotMatch(rest, /임상추론 코칭|감별진단:/);
  assert.match(rest, /개선점/);
  assert.match(rest, /대화 확인으로 조정한 항목\n- 도입/);
});

test("번호·굵은 글씨·목록 기호·다른 칸 이름도 읽는다", () => {
  const md = "개선점\n- a\n\n**4. 임상추론 코칭**\n- **감별 진단**: A\n- 검사 계획: B\n- 처치 및 설명: C\n";
  const { rows, rest } = splitCoaching(md);
  assert.deepEqual(rows, [
    { label: "감별진단", text: "A" },
    { label: "검사", text: "B" },
    { label: "처치·설명", text: "C" },
  ]);
  assert.equal(rest, "개선점\n- a");
});

test("코칭이 없거나 칸을 못 읽으면 채점문을 그대로 둔다", () => {
  assert.deepEqual(splitCoaching("개선점\n- a"), { rows: [], rest: "개선점\n- a" });
  const odd = "개선점\n- a\n\n임상추론 코칭\n그냥 한 문단으로 쓴 코칭";
  assert.deepEqual(splitCoaching(odd), { rows: [], rest: odd });
  assert.equal(coachingHtml([]), "");
});

test("상자는 이스케이프하고, 결과 창에서 점수 표 아래·채점문 밖에 그린다", () => {
  assert.match(coachingHtml([{ label: "검사", text: "<b>CT</b>" }]), /&lt;b&gt;CT/);
  const scored = { rows: [{ section: "병력청취", label: "도입", key: "intro", mark: "O", got: 5, pts: 5 }], total: 90, grade: "우수" };
  const h = evalCardHtml({ record: { total: 90, grade: "우수" }, mdText: EVAL, topic: "가슴통증", scored, nextHtml: "", records: null, canStudy: false });
  assert.match(h, /class="iv-coach"/);
  assert.ok(h.indexOf("iv-coach") > h.indexOf("iv-score"));
  const body = h.slice(h.indexOf("iv-eval-body"));
  assert.doesNotMatch(body, /감별진단:/);
  assert.match(body, /대화 확인으로 조정한 항목/);
});

test("넷째 칸 '다음엔'(2026-12-14)도 읽고, '다음에는'·'다음 면담에서' 이름도 받는다", () => {
  const md = '임상추론 코칭\n감별진단: A\n검사: B\n처치·설명: C\n다음엔: "숨이 차지는 않으세요?" — 폐색전증을 가르는 질문이다.\n';
  const { rows } = splitCoaching(md);
  assert.deepEqual(rows.map((r) => r.label), ["감별진단", "검사", "처치·설명", "다음엔"]);
  assert.match(rows[3].text, /^"숨이 차지는 않으세요\?" — 폐색전증/);
  for (const name of ["다음에는", "다음 면담에서"]) {
    assert.equal(splitCoaching(`임상추론 코칭\n감별진단: A\n${name}: D\n`).rows[1].label, "다음엔", name);
  }
});

test("'4. 임상추론 코칭' 아래 제목을 한 번 더 쓴 채점문도 칸을 읽는다 (2026-12-14 Gemma 실면담)", () => {
  const md = "3. 개선점\n- a\n\n4. 임상추론 코칭\n임상추론 코칭\n감별진단: A\n검사: B\n처치·설명: C\n다음엔: D\n\n```cpx-record\n{}\n```";
  const { rows, rest } = splitCoaching(md);
  assert.deepEqual(rows.map((r) => r.label), ["감별진단", "검사", "처치·설명", "다음엔"]);
  assert.doesNotMatch(rest, /임상추론 코칭/);
});
