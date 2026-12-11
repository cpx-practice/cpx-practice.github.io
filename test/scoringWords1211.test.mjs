// 2026-12-11 회귀 점검: 원인 질문("어떤 것 때문에 아프신 것 같으세요?")과 진찰 결과 알림("코 안을 보니 …")을 못 읽어
// ICE·요약·확인이 잘못 깎였고, "항목 (O): 근거" 형식에서는 지어낸 인용이 남았다. 워커 src/shared/scoring.js 사본도 같다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHECKS, dropFakeQuotes } from "../docs/scoring.js";

test("원인 질문·진찰 결과 알림 낱말", () => {
  assert.match("어떤 것 때문에 아프신 것 같으세요?", CHECKS.iceIdea);
  assert.match("왜 아프신 것 같으세요?", CHECKS.iceIdea);
  assert.match("코 안을 보니 오른쪽에 혹이 보이고 쉽게 피가 나며", CHECKS.peSummary);
  assert.match("목에 단단한 멍울이 만져졌습니다", CHECKS.peSummary);
  assert.doesNotMatch("배를 보겠습니다", CHECKS.peSummary);
});

test("'항목 (O): 근거' 형식에서도 대화에 없는 인용을 뺀다", () => {
  const out = dropFakeQuotes('3. ICE (O): 생각("왜 아픈지 궁금해요"), 걱정("가장 걱정되시는 건요?")', [{ role: "user", text: "가장 걱정되시는 건요?" }]);
  assert.doesNotMatch(out, /궁금해요/);
  assert.match(out, /가장 걱정되시는 건요/);
});

test("acuteOnset: 하루 안에 시작됐다는 환자 말만 급성으로 본다", async () => {
  const { acuteOnset } = await import("../docs/scoring.js");
  const a = (t) => acuteOnset([{ role: "assistant", text: t }]);
  assert.equal(a("14시간 전쯤에요."), true);
  assert.equal(a("오늘 아침에 TV를 보던 중에 갑자기 시작됐어요."), true);
  assert.equal(a("1년 전쯤부터요."), false);
  assert.equal(a("오늘 약 먹는 걸 깜빡했어요."), false);
});
