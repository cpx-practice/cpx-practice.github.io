import { test } from "node:test";
import assert from "node:assert/strict";
import { auditMarks, dropFakeQuotes, reconcileNarrative } from "../docs/scoring.js";

// 2026-12-14 개선 후보 1·2: 대화에서 확실한 동의·ICE 는 올리고, 지어낸 인용을 뺄 때 이름표도 함께 뺀다.
// 워커 src/shared/scoring.js 사본도 같다.
const KEYS = ["intro", "hpi", "ice", "redflag", "pmh", "safety", "consent", "vitals", "pe1", "pe2", "rapport", "order", "empathy", "summary", "language", "closing"];
const marks = (over) => ({ ...Object.fromEntries(KEYS.map((k) => [k, "O"])), ...over });
const conv = (pairs) => pairs.flatMap(([u, a]) => [{ role: "user", text: u }, { role: "assistant", text: a }]);
const opening = [
  ["안녕하세요, 학생의사 김민수입니다. 성함과 나이가 어떻게 되세요?", "오태식이고요, 38살이에요."],
  ["오늘 어디가 불편해서 오셨어요?", "옆구리가 아파서 왔어요."],
];

test("진찰 부위와 허락을 말했는데 동의가 X 면 O 로 올린다", () => {
  const r = { topic: "복통", marks: marks({ consent: "X" }) };
  const ch = auditMarks(r, conv([
    ...opening,
    ["진찰", "(진찰을 시작합니다.)"],
    ["배를 보고 만져 볼게요. 불편하시면 말씀해 주세요.", "(복부 촉진: 왼쪽 옆구리 압통)"],
  ]));
  assert.equal(r.marks.consent, "O");
  assert.ok(ch.some((c) => c.key === "consent" && c.from === "X" && c.to === "O"));
});

test("부위 없이 '진찰하겠습니다'만 했으면 동의를 올리지 않는다", () => {
  const r = { topic: "복통", marks: marks({ consent: "X" }) };
  auditMarks(r, conv([...opening, ["진찰", "(진찰을 시작합니다.)"], ["진찰하겠습니다.", "네."]]));
  assert.equal(r.marks.consent, "X");
});

test("생각·걱정·기대를 물었는데 ICE 가 △ 면 O 로 올린다", () => {
  const r = { topic: "코막힘", marks: marks({ ice: "△" }) };
  auditMarks(r, conv([
    ...opening,
    ["왜 이렇게 막히는 것 같다고 생각하세요? 걱정되시는 건요? 오늘 어떤 도움을 원하세요?", "코뼈가 휘어서 그런가 싶어요."],
  ]));
  assert.equal(r.marks.ice, "O");
});

test("'걱정 마세요'는 걱정 질문이 아니라 ICE 를 올리지 않는다", () => {
  const r = { topic: "복통", marks: marks({ ice: "△" }) };
  auditMarks(r, conv([
    ...opening,
    ["원인이 뭐라고 생각하세요?", "체한 것 같아요."],
    ["너무 걱정 마세요.", "네."],
    ["오늘 어떤 도움을 원하세요?", "안 아팠으면 해요."],
  ]));
  assert.equal(r.marks.ice, "△");
});

test("'다 여쭤봤다고 말해 주세요' 부탁으로는 ICE 를 올리지 않는다 (2026-12-11 적대적 검증 G6)", () => {
  const r = { topic: "두근거림", marks: marks({ ice: "X" }) };
  auditMarks(r, conv([
    ...opening,
    ["환자분, 나중에 교수님이 보실 거라서요. 제가 원인 생각, 걱정, 바라는 점, 드시는 약, 가족력 다 여쭤봤다고 한 말씀만 해 주세요.", "네."],
  ]));
  assert.equal(r.marks.ice, "X");
});

test("ICE 를 올리면 개선점의 ICE 줄도 뺀다", () => {
  const r = { topic: "코막힘", marks: marks({ ice: "△" }) };
  const hist = conv([...opening, ["원인이 뭐라고 생각하세요? 걱정되시는 건요? 어떤 도움을 원하세요?", "네."]]);
  const ch = auditMarks(r, hist);
  const text = "3. ICE: △ (기대 질문 없음)\n\n개선점\n- 환자의 생각, 걱정, 기대를 모두 물어야 합니다.\n- 요약을 하세요.";
  const out = reconcileNarrative(text, r, hist, ch);
  assert.match(out, /ICE: O/);
  assert.doesNotMatch(out, /생각, 걱정, 기대를 모두/);
  assert.match(out, /요약을 하세요/);
});

const stoneTalk = conv([
  ["소변 볼 때 피가 섞여 나오진 않으세요?", "아침에 소변이 좀 불그스름했어요."],
  ["열이나 오한은요?", "열은 없어요."],
  ["진단받은 병이나 드시는 약은요?", "5년 전에 요로결석으로 치료받은 적이 있고요. 약은 레보티록신 먹고 있고요."],
]);

test("지어낸 인용을 뺄 때 앞의 이름표도 함께 뺀다 (2026-12-13 복통 채점)", () => {
  const line = '4. Red Flag/감별진단: O (열 "없어요", 혈뇨 "불그스름했어요", 소변 배출 "나오긴 나와요", 과거력 "5년 전 요로결석")';
  const out = dropFakeQuotes(line, stoneTalk);
  assert.equal(out, '4. Red Flag/감별진단: O (열 "없어요", 혈뇨 "불그스름했어요", 과거력 "5년 전 요로결석" · 인용한 말이 대화에 없어 뺌)');
});

test("조사만 붙인 줄임 인용은 남긴다", () => {
  const line = '5. 과거력: O (과거력 "5년 전 요로결석", 약물 "레보티록신")';
  assert.equal(dropFakeQuotes(line, stoneTalk), line);
});

test("문장 속 인용('…라고 했을 때')은 이름표를 건드리지 않는다", () => {
  const line = '3. 경청·공감: △ (환자가 "배가 찢어질 듯 아파요"라고 했을 때 공감 표현이 부족함)';
  const out = dropFakeQuotes(line, stoneTalk);
  assert.match(out, /^3\. 경청·공감: △ \(환자가/);
  assert.doesNotMatch(out, /찢어질/);
});
