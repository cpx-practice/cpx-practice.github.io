import { test } from "node:test";
import assert from "node:assert/strict";
import { dropFakeQuotes, dropFakeClaims } from "../docs/scoring.js";

// 2026-12-18 실면담 회귀 점검: 조사·어미만 다른 인용이 빠짐, 인용을 뺀 뒤 쉼표 뒤 빈칸이 사라짐,
// "담배 끊으셔야"를 "금연"으로 쓴 코칭 칸이 통째로 빠짐. 워커 src/shared/scoring.js 사본도 같다.
const talk = (pairs) => pairs.flatMap(([u, a]) => [{ role: "user", text: u }, { role: "assistant", text: a }]);

test("조사·어미만 바꾼 환자 말 인용은 남긴다", () => {
  const hist = talk([
    ["어깨나 엉덩이가 뻣뻣하진 않으세요?", "어깨랑 엉덩이 근육은 뻣뻣해요."],
    ["어디가 불편하세요?", "명치가 묵직하고 답답해요."],
  ]);
  const line = 'redflag: O ("어깨와 엉덩이 근육은 뻣뻣해요", "명치가 묵직하고 답답하며")';
  assert.equal(dropFakeQuotes(line, hist), line);
  // 대화에 없는 말은 여전히 뺀다
  const fake = 'hpi: O ("명치가 묵직하고 답답하며", "소화제 먹어도 별 효과 없음" 등 질문함)';
  assert.equal(dropFakeQuotes(fake, hist), 'hpi: O ("명치가 묵직하고 답답하며" 등 질문함 · 인용한 말이 대화에 없어 뺌)');
});

test("가운데 인용을 빼도 남은 인용 사이 띄어쓰기를 지킨다", () => {
  const hist = talk([["언제부터요?", "3개월 전부터요. 음식을 먹으면 더 답답해져요."]]);
  const out = dropFakeQuotes('hpi: O ("3개월 전부터", "빈속일 때 심해짐", "음식을 먹으면 더 답답해짐" 등 질문함)', hist);
  assert.match(out, /"3개월 전부터", "음식을 먹으면 더 답답해짐" 등/);
  assert.doesNotMatch(out, /","/);
});

test("금연·절주를 다른 말로 교육했으면 코칭 처치·설명 칸을 지우지 않는다", () => {
  const hist = talk([["기흉이 의심됩니다. 담배는 꼭 끊으셔야 재발을 줄일 수 있습니다.", "네."]]);
  const line = "처치·설명: 금연의 중요성을 강조했다.";
  assert.equal(dropFakeClaims(line, hist), line);
  // 학생이 하지 않은 교육은 여전히 뺀다
  assert.equal(dropFakeClaims("처치·설명: 금연의 중요성을 강조했다.", talk([["X-ray 찍겠습니다.", "네."]])), "");
});

test("처치·설명 칸의 '설명했어야 했다'·'안내해야 한다'·'설명하지 않았다'는 지어낸 칭찬이 아니다 (2026-12-19 어지럼)", () => {
  const hist = [{ role: "user", text: "안녕하세요. 검사를 해 보겠습니다." }];
  for (const line of [
    "처치·설명: 급성 소뇌경색 의심 시 즉각적인 입원과 응급 뇌 영상 검사의 필요성을 설명했어야 했다.",
    "처치·설명: 입원 치료를 안내해야 한다.",
    "처치·설명: 금식 필요성을 설명하지 않았다.",
  ]) assert.equal(dropFakeClaims(line, hist), line);
  // 정말 하지 않은 것을 했다고 쓴 칭찬은 여전히 뺀다
  assert.equal(dropFakeClaims("처치·설명: 금식과 입원 필요성을 설명했다.\n다음엔: x", hist), "다음엔: x");
});
