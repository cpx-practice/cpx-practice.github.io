// 2027-01-01 추가 면담 점검에서 학생이 실제로 한 말
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHECKS, isExamStart } from "../docs/scoring.js";

const YES = {
  iceExpect: ["오늘 진료에서 얻어 가고 싶으신 게 있으세요?"],
  summary: ["한 달 전부터 빈속에 명치가 쓰리고 진통제를 거의 매일 드신다. 이렇게 알면 될까요?", "열 달 동안 12킬로 빠졌고 살찔까 봐 적게 드셨다는 얘기네요. 제가 놓친 거 있어요?", "넉 달 전부터 생리 양이 늘고 추위 타고 6킬로 찌셨다. 더 보탤 거 있으세요?"],
  feasible: ["오늘 피검사로 전해질 보고 심전도 찍고 싶어요. 하고 가실래요?", "피검사로 빈혈 보고 초음파 할게요. 오늘 다 하셔도 될까요?"],
  peSummary: ["혀 옆에 상처가 있고 팔다리 힘이나 반사는 다 정상이세요"],
  closing: ["검사하고 이따 다시 얘기해요", "검사 다 나오면 그때 다시 만나서 얘기해요", "다음 주에 결과 같이 봐요. 따뜻하게 입고 가세요"],
};
const NO = {
  iceExpect: ["병은 어디서 얻으셨어요?"],
  summary: ["가족 중에 아픈 분 있어요?", "빠진 이 있으세요?"],
  feasible: ["전에 내시경 하고 오셨어요?"],
  peSummary: ["반사는 정상이라고 들으셨어요?"],
  closing: ["그때 무슨 얘기하셨어요?"],
};
for (const key of Object.keys(YES)) {
  test(`${key}: 추가 점검에서 나온 말을 알아듣는다`, () => { for (const t of YES[key]) assert.match(t, CHECKS[key], t); });
  test(`${key}: 추가 점검 — 다른 뜻의 말은 세지 않는다`, () => { for (const t of NO[key]) assert.doesNotMatch(t, CHECKS[key], t); });
}
test("보는 곳이나 동작으로 말한 진찰도 진찰 시작이다", () => {
  for (const t of ["갈비뼈 밑을 누르고 있을게요. 숨 들이마셔보세요", "왼쪽 갈비뼈 아래 비장 만져지는지 볼게요", "배 눈으로 먼저 볼게요", "팔이랑 등에 솜털 있나 볼게요", "손등에 굳은살 있는지 볼게요", "입안이랑 이 볼게요", "얼굴 찡그리고 이 해보세요", "양팔 앞으로 들고 눈 감고 계세요", "질경 넣어서 자궁 입구 볼게요. 숨 내쉬세요"]) assert.ok(isExamStart(t), t);
  for (const t of ["피검사로 빈혈 있나 볼게요", "초음파로 간이 커졌는지 볼게요", "CT 찍어서 덩이가 있는지 볼게요", "조직검사로 멍울 있는지 볼게요", "갈비뼈 아래가 아프세요?"]) assert.ok(!isExamStart(t), t);
});
