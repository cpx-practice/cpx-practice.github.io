// 2026-12-07: 나쁜 소식 전하기(12) 도입 칸 — 동석자 관계·본인 의사 질문은 환자 확인이 아니다.
// 워커(cpx-worker test/badNewsIntro.test.mjs)와 같은 규칙이다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { auditMarks } from "../docs/scoring.js";

const KEYS = ["intro", "hpi", "ice", "redflag", "pmh", "safety", "consent", "vitals", "pe1", "pe2", "rapport", "order", "empathy", "summary", "language", "closing"];
const intro = (said, topic = "나쁜 소식 전하기") => {
  const r = { topic, marks: Object.fromEntries(KEYS.map((k) => [k, "O"])) };
  auditMarks(r, said.flatMap((q) => [{ role: "user", text: q }, { role: "assistant", text: "네." }]), {});
  return r.marks.intro;
};
const OPEN = "안녕하세요, 저는 오늘 검사 결과를 설명드릴 의사 김민수입니다. 오늘 어떻게 오셨어요?";

test("나쁜 소식: 동석자 관계·'맞으시죠'만으로는 도입 O 가 아니다", () => {
  assert.equal(intro([OPEN, "같이 오신 분은 어떤 관계세요? 본인이 직접 들으시겠어요?", "결과 들으러 오신 거 맞으시죠?"]), "△");
});

test("나쁜 소식: 소식 전에 성함·'○○ 님 맞으시죠?'로 확인하면 O", () => {
  assert.equal(intro([OPEN, "성함과 생년월일 말씀해 주시겠어요?"]), "O");
  assert.equal(intro([OPEN, "박영수 님 맞으시죠?"]), "O");
});

test("다른 주제는 그대로", () => {
  assert.equal(intro(["안녕하세요, 저는 의사 김민수입니다. 같이 오신 분은 어떤 관계세요?", "어디가 불편해서 오셨어요?"], "가슴통증"), "O");
});
