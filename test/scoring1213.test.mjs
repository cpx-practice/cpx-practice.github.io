import { test } from "node:test";
import assert from "node:assert/strict";
import { auditMarks, CHECKS } from "../docs/scoring.js";

// 2026-12-12 최근 카드 면담 검수(갈색세포종): "어떤 병이라고 생각하셨어요?"가 생각(원인) 질문으로 안 잡혀 ICE 가 O→△로 내려갔다.
// 워커 src/shared/scoring.js 사본도 같다.
const allO = () => Object.fromEntries(["intro", "hpi", "ice", "redflag", "pmh", "safety", "consent", "vitals", "pe1", "pe2", "rapport", "order", "empathy", "summary", "language", "closing"].map((k) => [k, "O"]));
const conv = (pairs) => pairs.flatMap(([u, a]) => [{ role: "user", text: u }, { role: "assistant", text: a }]);

test("과거형·'무슨 병 같으세요'도 생각(원인) 질문이다", () => {
  for (const q of ["어떤 병이라고 생각하셨어요?", "무슨 병 같으세요?", "어떤 병일 것 같으세요?", "어느 병인 것 같으세요?", "원인이 뭐라고 생각하셔요?"]) {
    assert.ok(CHECKS.iceIdea.test(q), q);
  }
  for (const q of ["어떤 병원 다니세요?", "무슨 병원에 가셨어요?", "어디가 불편하세요?"]) assert.ok(!CHECKS.iceIdea.test(q), q);
});

test("'어떤 병이라고 생각하셨어요?'로 물었으면 ICE 를 △로 내리지 않는다", () => {
  const r = { topic: "고혈압", marks: allO() };
  auditMarks(r, conv([
    ["안녕하세요, 학생의사 김민수입니다. 성함과 나이가 어떻게 되세요?", "이지은, 34살이에요."],
    ["혹시 어떤 병이라고 생각하셨어요?", "갑상선 문제인가 싶었어요."],
    ["가장 걱정되시는 건 뭐예요?", "큰 병일까 봐요."],
    ["오늘 어떤 도움을 받고 싶으세요?", "원인을 알고 싶어요."],
  ]));
  assert.equal(r.marks.ice, "O");
});
