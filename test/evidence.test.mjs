// 채점표 항목별 "내가 한 말"(evidence.js).  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { itemEvidence } from "../docs/evidence.js";

const u = (text) => ({ role: "user", text });
const a = (text) => ({ role: "assistant", text });

const history = [
  u("안녕하세요. 저는 의사 김민수입니다. 성함이 어떻게 되세요?"),
  a("박영희입니다."),
  u("어디가 불편해서 오셨어요?"),
  a("배가 아파요."),
  u("언제부터 아프셨어요?"),
  a("어제부터요."),
  u("혹시 짚이는 원인이 있으세요?"),
  a("잘 모르겠어요."),
  u("가장 걱정되시는 게 뭐예요?"),
  a("맹장일까 봐요."),
  u("드시는 약이나 앓는 병 있으세요?"),
  a("없어요."),
  u("최근에 체중이 줄었나요?"),
  a("아니요."),
  u("정리하면 어제부터 배가 아프신 거 맞으시죠?"),
  a("네."),
  u("배 진찰을 하겠습니다. 불편하시면 말씀해 주세요."),
  a("네."),
  u("진찰"),
  a("(환자가 눕습니다.)"),
  u("혈압 재 보겠습니다."),
  a("(혈압 120/80)"),
  u("배를 눌러 보겠습니다."),
  a("(오른쪽 아랫배 압통)"),
  u("진찰해 보니 오른쪽 아랫배가 아프십니다. 피검사를 해 보겠습니다. 오늘 받으실 수 있으세요? 심해지면 바로 응급실로 오세요."),
  a("네."),
  u("감사합니다. 조심히 가세요."),
  a("감사합니다."),
  u("평가"),
  a("채점 …"),
];

test("항목별로 학생 말을 골라 붙인다", () => {
  const ev = itemEvidence(history, { redFlagQs: [] });
  assert.ok(ev.intro.quotes.some((q) => q.includes("저는 의사 김민수입니다")));
  assert.match(ev.hpi.note, /진찰 전 질문 \d+개/);
  assert.ok(ev.ice.quotes.some((q) => q.includes("짚이는 원인")));
  assert.ok(ev.redflag.quotes.some((q) => q.includes("체중")));
  assert.ok(ev.pmh.quotes.some((q) => q.includes("앓는 병")));
  assert.ok(ev.summary.quotes.some((q) => q.includes("정리하면")));
  assert.ok(ev.consent.quotes[0].includes("진찰을 하겠습니다"));
  assert.ok(ev.vitals.quotes[0].includes("혈압"));
  assert.ok(ev.pe1.quotes.some((q) => q.includes("배를 눌러")));
  assert.ok(ev.safety.quotes.some((q) => /받으실 수 있으세요|응급실/.test(q)));
  assert.ok(ev.closing.quotes[0].includes("조심히"));
  // 표현으로 가를 수 없는 항목은 붙이지 않는다
  for (const k of ["rapport", "order", "empathy", "language", "pe2"]) assert.equal(ev[k], undefined);
});

test("긴 말은 맞은 문장만 짧게, 평가 뒤 말은 보지 않는다", () => {
  const long = "네 알겠습니다. " + "가".repeat(100) + " 그리고 가장 걱정되시는 게 뭐예요?";
  const ev = itemEvidence([u(long), a("음"), u("평가"), u("걱정되는 점이 있으세요?")], {});
  assert.equal(ev.ice.quotes.length, 1);
  assert.ok(ev.ice.quotes[0].length <= 70, ev.ice.quotes[0]);
  assert.ok(ev.ice.quotes[0].includes("걱정"));
});

test("나쁜 소식 전하기는 증상 문진 칸(hpi·redflag·pmh·safety·ice)에 붙이지 않는다", () => {
  const ev = itemEvidence(history, { badNews: true });
  for (const k of ["hpi", "redflag", "pmh", "safety", "ice"]) assert.equal(ev[k], undefined);
  assert.ok(ev.intro);
});

test("위험 신호 질문 목록이 있으면 그 질문을 근거로", () => {
  const ev = itemEvidence([u("가만히 있어도 숨이 차세요?"), a("아니요"), u("평가")], { redFlagQs: ["가만히 있어도 숨이 찬가요?"] });
  assert.ok(ev.redflag.quotes[0].includes("가만히"));
});
