import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcileRecord, dropFakeClaims } from "../docs/scoring.js";
import { applyMarkChanges, parseEvalItems } from "../docs/export.js";

// 2026-12-12 어제 수정 뒤 실면담 점검에서 나온 작은 문제 셋.
const talk = (...said) => said.flatMap((t) => [{ role: "user", text: t }, { role: "assistant", text: "네" }]);

test("학생이 말한 검사는 빠진 필수 검사에서 뺀다 — '심전도'를 말했는데 '12유도 심전도' 누락", () => {
  const r = { topic: "두근거림", missedRequired: "12유도 심전도 및 심초음파 검사 계획", marks: { safety: "O" } };
  const ch = reconcileRecord(r, talk("심전도와 피검사를 하고 결과 보고 설명드리겠습니다."));
  assert.equal(r.missedRequired, "심초음파 검사 계획");
  assert.equal(ch[0].label, "빠진 필수 검사");
  const r2 = { topic: "가슴통증", missedRequired: "12유도 심전도", marks: { safety: "O" } };
  reconcileRecord(r2, talk("ECG 찍어 보겠습니다."));
  assert.equal(r2.missedRequired, "");
  assert.equal(r2.marks.safety, "O");
});

test("문진에 검사 이름이 나오거나, 안 한다고 했거나, 이름이 다르면 그대로 둔다", () => {
  const r = { topic: "복통", missedRequired: "소변 검사, 복부 CT", marks: { safety: "O" } };
  reconcileRecord(r, talk("소변 볼 때 아프세요?", "피검사 하겠습니다"));
  assert.equal(r.missedRequired, "소변 검사, 복부 CT");
  assert.equal(r.marks.safety, "△");
  const r2 = { topic: "가슴통증", missedRequired: "심전도", marks: { safety: "O" } };
  reconcileRecord(r2, talk("심전도는 안 해도 될 것 같아요"));
  assert.equal(r2.missedRequired, "심전도");
  const r3 = { topic: "가슴통증", missedRequired: "심장 초음파", marks: { safety: "O" } };
  reconcileRecord(r3, talk("복부 초음파 하겠습니다"));
  assert.equal(r3.missedRequired, "심장 초음파");
});

test("대화 확인으로 올린 칸은 AI 가 깎은 이유를 지우고 확인 메모만 남긴다", () => {
  const md = "1. 도입: X (개방형 질문은 좋았으나 생년월일을 묻지 않음)\n- **진찰 전 설명·동의**: **O** (\"손 씻고\")";
  const out = applyMarkChanges(md, [
    { label: "도입", from: "X", to: "O", reason: "자기소개·환자 확인·개방형 질문 모두 대화에 있음" },
    { label: "진찰 전 설명·동의", from: "O", to: "△", reason: "허락 없음" },
  ]);
  const items = parseEvalItems(out);
  assert.equal(items[0].mark, "O");
  assert.doesNotMatch(items[0].comment, /생년월일/);
  assert.match(items[1].comment, /손 씻고.*허락 없음/); // 낮춘 칸은 예전처럼 근거 + 메모
});

test("처치·설명·잘한 점에서 학생이 하지 않은 교육을 했다고 쓴 문장은 뺀다", () => {
  const hist = talk("흉부 X선 검사를 하겠습니다. 숨이 차거나 피가 섞인 가래가 나오면 바로 오세요.");
  const ev = [
    "잘한 점",
    "- 금연과 체중 감량을 잘 권유했다.",
    "- 위험 신호 발생 시 대처법을 안내했다.",
    "임상추론 코칭",
    "처치·설명: 대증 치료와 수분 섭취를 안내하며, 재방문하도록 교육한 점이 적절하다. 흉부 X선을 계획한 점도 좋다.",
  ].join("\n");
  const out = dropFakeClaims(ev, hist);
  assert.doesNotMatch(out, /금연과 체중/);
  assert.match(out, /위험 신호 발생 시 대처법/); // 뭉뚱그린 말은 둔다
  assert.doesNotMatch(out, /수분 섭취/);
  assert.match(out, /처치·설명: 흉부 X선을 계획한 점도 좋다\./);
  // 학생이 그 낱말을 말했으면 둔다
  const kept = dropFakeClaims("처치·설명: 저염식과 카페인 제한을 교육했다.", talk("짠 음식과 카페인을 줄이세요."));
  assert.match(kept, /카페인 제한/);
});
