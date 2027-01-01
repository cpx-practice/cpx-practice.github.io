// 2027-01-02 면담 점검에서 학생이 실제로 한 말
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHECKS, isExamStart, reconcileNarrative } from "../docs/scoring.js";

const YES = {
  summary: ["사흘 전에 오래 서 계시다가 정신을 잃으셨네요. 이렇게 들었는데 다른 점 있을까요?", "생리는 7주 전이 마지막이고 루프 끼고 계신다. 제가 들은 게 맞아요?"],
  feasible: ["심전도 찍고 피검사로 빈혈이랑 혈당 볼게요. 오늘 하고 가시는 데 문제 없으세요?"],
  closing: ["심전도 보고 이따 말씀드릴게요. 천천히 일어나세요"],
};
const NO = {
  summary: ["소문은 어떻게 들었는데요?", "예방주사는 다 맞아요?"],
  feasible: ["집에 가시는 데 문제 없으세요?"],
  closing: ["결과는 이따 들으셨어요?"],
};
for (const key of Object.keys(YES)) {
  test(`${key}: 1월 2일 점검에서 나온 말을 알아듣는다`, () => { for (const t of YES[key]) assert.match(t, CHECKS[key], t); });
  test(`${key}: 1월 2일 점검 — 다른 뜻의 말은 세지 않는다`, () => { for (const t of NO[key]) assert.doesNotMatch(t, CHECKS[key], t); });
}
test("동작으로 말한 진찰도 진찰 시작이다(1월 2일)", () => {
  for (const t of ["눈꺼풀 내려서 핏기 있는지 볼게요", "목 혈관에서 소리 나는지 들어볼게요", "팔다리 힘 줘보세요", "눈 튀어나왔는지 옆에서 볼게요", "제 손가락 따라 눈만 움직여보세요", "질 안쪽이랑 자궁목 볼게요", "한쪽 손 배에 얹고 자궁목 살짝 흔들어볼게요. 아프세요?"]) assert.ok(isExamStart(t), t);
  for (const t of ["배에서 소리 나는지 들어보셨어요?", "팔에 힘이 빠지세요?", "눈이 튀어나왔는지 사진으로 확인할게요", "질 안쪽이 가려우세요?"]) assert.ok(!isExamStart(t), t);
});

test("도입이 O 면 자기소개를 하라는 개선점을 뺀다", () => {
  const shown = ["개선점", '- "처음 뵙겠습니다. 저는 의사입니다"와 같이 명확한 자기소개를 먼저 하는 것이 좋겠다.', "- 신분증을 챙기라는 말을 더 부드럽게 하면 좋겠다.", "- 통증 점수를 물으면 좋겠다.", "", "임상추론 코칭", "감별진단: 자기소개 없음"].join("\n");
  const run = (intro) => reconcileNarrative(shown, { marks: { intro } }, null, []);
  assert.doesNotMatch(run("O"), /명확한 자기소개/);
  assert.match(run("O"), /신분증을 챙기라는/);
  assert.match(run("O"), /감별진단: 자기소개 없음/);
  assert.match(run("△"), /명확한 자기소개/);
});
