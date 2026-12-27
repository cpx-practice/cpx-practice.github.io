// 2026-12-27 매일 면담 점검에서 찾은 것 — 했는데 채점이 못 알아들은 말과 "목둘레 재볼게요"
import test from "node:test";
import assert from "node:assert/strict";
import { CHECKS, auditMarks, isExamStart } from "../docs/scoring.js";

const YES = {
  iceIdea: ["이번에도 돌인 것 같으세요?"],
  iceExpect: ["오늘 뭐를 해드리면 도움이 될까요?", "오늘 뭐 확인하면 마음이 놓이실까요?"],
  peSummary: [
    "오른쪽 옆구리 두드릴 때 많이 아파하셨고 배는 부드러우세요",
    "네 다 끝났습니다. 맥박이 54회로 좀 느리고 반사도 느리게 돌아와요",
    "다 봤어요. 목둘레가 두꺼우시고 목 안이 좁은 편이세요",
    "진찰은 이상 없으시고 기억력도 좋으세요",
    "배 아픈 데는 없으시고 피부도 괜찮으세요",
    "발끝 감각이 떨어져 있고 발목 반사도 약하시네요",
    "입이 말라 있고 일어설 때 혈압이 떨어지시네요. 방광은 안 차 있어요",
  ],
  feasible: ["조영제 없는 CT 찍을게요. 지금 바로 진행해도 되죠?", "피검사로 갑상선 호르몬이랑 전해질 볼게요. 오늘 뽑고 가실래요?",
    "잠 너무 못 주무시면 도와드릴 수는 있어요. 상담이나 사별 모임 연결해드릴까요?",
    "단백질이랑 콩팥 수치 보고 필요하면 더 볼게요. 오늘 소변이랑 피 뽑으실 수 있으세요?",
    "항불안 효과 있는 항우울제 써볼 수 있어요. 어떻게 하고 싶으세요?"],
  closing: ["네, 다음 주에 결과 보면서 다시 얘기해요"],
};
const NO = {
  iceIdea: ["언제인 것 같으세요?", "괜찮을 것 같으세요?"],
  iceExpect: ["뭐를 드시면 나아져요?"],
  peSummary: ["두드릴 때 아프세요?", "변이 부드러우세요?", "맥이 빠르게 뛰어요?", "배가 많이 아프시겠네요", "허리가 아파서 힘드시네요"],
  feasible: ["오늘 여기 앉으실래요?", "바로 누우세요"],
  closing: ["다음 주에 검사 결과 설명할게요. 이야기 좀 더 해주세요"],
};
for (const key of Object.keys(YES)) {
  test(`${key}: 학생이 실제로 한 말을 알아듣는다`, () => { for (const t of YES[key]) assert.match(t, CHECKS[key], t); });
  test(`${key}: 다른 뜻의 말은 세지 않는다`, () => { for (const t of NO[key]) assert.doesNotMatch(t, CHECKS[key], t); });
}

test("목둘레를 재겠다는 말은 진찰 시작이다", () => {
  assert.ok(isExamStart("목둘레 재볼게요"));
  for (const t of ["목둘레가 어떻게 되세요?", "허리둘레 재보신 적 있으세요?"]) assert.ok(!isExamStart(t), t);
});

test("몸 부위에 무엇이 있나 보겠다는 말도 진찰 시작이다", () => {
  for (const q of ["피부에 노란 거나 좁쌀 같은 거 난 데 있나 볼게요", "다리 부었나 볼게요", "입이 말랐는지 볼게요", "목에 혹 만져지는지 볼게요", "흰자 노란지 볼게요", "배 만져서 간 커졌나 볼게요", "손 뻗어보세요. 떨리는지 볼게요", "일어나서 걸어보세요", "양팔 앞으로 들어보세요", "어머니 눈 떠보세요. 여기 어디예요?", "제가 단어 세 개 말할게요. 비행기 연필 소나무. 따라해보세요"]) assert.ok(isExamStart(q), q);
  for (const q of ["눈이 노래진 적 있는지 볼게요", "다리 부은 게 약 때문인지 볼게요", "눈 노란 게 언제부터인지 볼게요", "배에 혹이 있는지 초음파로 볼게요", "집에서 매일 조금씩 걸어보세요", "주무실 때 다리를 베개에 올려보세요", "손이 언제 떨리는지 말씀해보세요"]) assert.ok(!isExamStart(q), q);
});

test("나쁜 소식 전하기에서 들은 말을 되말하게 하면 요약·확인으로 본다", () => {
  const marks = () => ({ summary: "O" });
  const talk = (t) => [{ role: "user", text: "안녕하세요 의대생 김하나입니다. 성함이랑 생년월일 확인할게요" }, { role: "assistant", text: "네." }, { role: "user", text: t }];
  const cut = (topic, t) => auditMarks({ topic, marks: marks() }, talk(t), {}).some((c) => c.key === "summary" && c.to === "X");
  const ask = "지금까지 말씀드린 거 어떻게 이해하셨는지 말씀해주실래요?";
  assert.ok(!cut("나쁜 소식 전하기", ask));
  assert.ok(cut("나쁜 소식 전하기", "앞으로 걱정되는 게 있으세요?"));
  assert.ok(cut("복통", ask));
});
