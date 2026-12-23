// 2026-12-23 전체 검수에서 고친 것 — 채점 규칙이 놓치거나 잘못 센 말, 기록 저장, 복습 카드 날짜, 글자 이스케이프.   node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { CHECKS, acuteOnset, auditMarks, isBareExam, isExamStart, missedRequired, reconcileRecord, scoreRecord } from "../docs/scoring.js";
import { buildRecordDocs, extractRecord, stripRecordBlock } from "../docs/evalRecord.js";

globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { escapeHtml } = await import("../docs/markdown.js");
const { isDue, nextText, review } = await import("../docs/flashcards.js");

const KEYS = ["intro", "hpi", "ice", "redflag", "pmh", "safety", "consent", "vitals", "pe1", "pe2", "rapport", "order", "empathy", "summary", "language", "closing"];
const rec = (over = {}, topic = "두통") => ({ topic, marks: { ...Object.fromEntries(KEYS.map((k) => [k, "O"])), ...over }, missedRequired: "", fatalReason: "", fatal: false });
const u = (text) => ({ role: "user", text });
const p = (text) => ({ role: "assistant", text });

test("바로 하는 진찰 말은 진찰 시작이고, 문진·검사 계획·나중 이야기는 아니다", () => {
  for (const t of ["혈압 재 볼게요.", "맥박 짚어 볼게요.", "안저 보겠습니다.", "심음 들을게요.", "산소포화도 측정하겠습니다.", "눈동자 볼게요. 동공 보겠습니다."]) assert.ok(isBareExam(t), t);
  for (const t of [
    "배 쪽 좀 볼게요. 언제부터 아프셨어요?",
    "혈압 조절은 어떻게 하세요?",
    "이따 배를 눌러 볼게요.",
    "초음파로 배를 볼게요.",
    "힘드셨겠어요. 좀 더 볼게요.",
    "잠시 뒤에 목을 볼게요.",
  ]) assert.ok(!isExamStart(t), t);
});

test("문진 질문의 '말씀해 주시겠어요'는 진찰 허락이 아니다", () => {
  const talk = (before) => [u("안녕하세요. 의대생 김하늘입니다."), p("네."), u(before), p("네."), u("진찰"), p("(진찰을 시작합니다.)"), u("배를 눌러 보겠습니다."), p("(압통 없음)"), u("평가")];
  const consent = (h) => auditMarks(rec(), h).find((c) => c.key === "consent");
  assert.ok(consent(talk("드시는 약을 말씀해 주시겠어요?")), "허락을 안 구했으면 낮춘다");
  assert.equal(consent(talk("이제 배를 눌러 볼 텐데 괜찮으세요? 불편하시면 말씀해 주세요.")), undefined);
});

test("진찰 양해와 증상 질문은 재방문·악화 안내로 세지 않는다", () => {
  const talk = (last) => [u("이제 배를 눌러 보겠습니다. 괜찮으세요?"), p("네."), u("배를 눌러 보겠습니다. 아프면 말씀해 주세요."), p("(압통 없음)"), u(last), p("네."), u("평가")];
  const safety = (last) => auditMarks(rec(), talk(last)).find((c) => c.key === "safety");
  assert.ok(safety("밤에 더 심해지세요?"));
  assert.ok(safety("응급실 가신 적 있으세요?"));
  assert.equal(safety("통증이 심해지면 바로 응급실로 오세요. 오늘 검사 받으실 수 있으세요?"), undefined);
});

test("악화 안내 없이 검사·치료 계획만 말했으면 Safety Netting 은 0점이 아니라 △, 계획도 없으면 X", () => {
  const talk = (last) => [u("이제 배를 눌러 보겠습니다. 괜찮으세요?"), p("네."), u("배를 눌러 보겠습니다. 아프면 말씀해 주세요."), p("(압통 있음)"), u(last), p("네."), u("평가")];
  const safety = (last) => auditMarks(rec(), talk(last)).find((c) => c.key === "safety")?.to;
  assert.equal(safety("위에 구멍이 났을 수 있어 바로 CT를 찍고 수액을 드리겠습니다. 수술이 필요할 수 있어요."), "△");
  assert.equal(safety("네, 알겠습니다. 수고하셨습니다."), "X");
});

test("핵심 진찰을 하나만 했다고 두 번째 칸을 해당없음으로 만점 주지 않는다", () => {
  const one = rec({ pe2: "N" });
  assert.equal(reconcileRecord(one).find((c) => c.key === "pe2")?.to, "X");
  assert.equal(one.marks.pe2, "X");
  const bad = rec({ pe1: "N", pe2: "N" }, "나쁜 소식 전하기");
  reconcileRecord(bad);
  assert.equal(bad.marks.pe2, "N", "나쁜 소식 전하기는 진찰이 없다");
});

test("미흡 사유·빠진 검사 칸의 '없음' 말투는 없음으로 읽는다", () => {
  for (const t of ["해당하는 항목 없음", "미흡 기준 해당 없음", "해당되지 않음", "해당 사항이 없습니다.", "없음 (모두 언급)", "null", "false"]) {
    assert.equal(missedRequired({ missedRequired: t }), "", t);
    assert.notEqual(scoreRecord({ ...rec(), fatalReason: t }).grade, "미흡", t);
  }
  assert.ok(missedRequired({ missedRequired: "심전도" }));
});

test("몇 시간 전에 시작했다는 말은 한글 숫자로도 급성이다", () => {
  for (const t of ["두 시간 전에 갑자기요.", "삼십 분 전부터요.", "스무 시간쯤 됐어요."]) assert.ok(acuteOnset([p(t)]), t);
  for (const t of ["두 달 전부터요.", "사흘 됐어요.", "하루에 두 시간쯤 자요."]) assert.ok(!acuteOnset([p(t)]), t);
});

test("걱정·생각 질문처럼 보여도 자살 생각·증상 질문은 ICE 질문이 아니다", () => {
  const h = (t) => [u(t), p("네."), u("평가")];
  const raised = (t) => auditMarks(rec({ ice: "△" }), h(t)).some((c) => c.key === "ice" && c.to === "O");
  assert.ok(!raised("죽고 싶다는 생각이 드세요? 요즘 불안하세요? 기대어 앉으면 편하세요?"));
  assert.ok(raised("무슨 병이라고 생각하세요? 제일 걱정되는 건 뭐예요? 오늘 뭘 기대하고 오셨어요?"));
});

test("이름 확인·받을 수 있는지 묻는 흔한 말을 알아듣는다", () => {
  for (const t of ["존함이 어떻게 되세요?", "김영희 님이세요?"]) assert.ok(CHECKS.idCheck.test(t), t);
  assert.ok(CHECKS.selfIntro.test("의대생 김하늘인데요"));
});

test("기록 블록: 울타리 이름이 json 이거나 끝이 잘리고 쉼표가 남아도 읽고, 채점문에서는 지운다", () => {
  for (const t of ['채점\n```json\n{"topic":"두통",}\n```', '채점\n```cpx-record\n{"topic":"두통"}']) {
    assert.equal(extractRecord(t)?.topic, "두통", t);
    assert.equal(stripRecordBlock(t), "채점");
  }
  assert.equal(extractRecord('```json\n["두통"]\n```'), null);
});

test("저장 문서: AI 가 길게 쓰거나 목록으로 준 칸을 보안 규칙 한도에 맞춘다", () => {
  const { rec: main } = buildRecordDocs({ uid: "u", record: { ...rec(), topic: ["두통", "편두통"], grade: "양".repeat(99), summary: "가".repeat(5000) }, evalText: "", script: "", consent: false, topicLabel: "두통", sessionId: "s", aiModel: "m", createdAt: 1, chunk: (s) => [s] });
  assert.equal(main.topic, "두통 편두통");
  assert.equal(main.grade.length, 40);
  assert.equal(main.note.length, 2000);
});

test("복습 카드: 다음 날은 시각과 상관없이 나오고, 볼 날 전에 또 넘겨도 간격이 늘지 않는다", () => {
  const card = { id: "두통|redflag", lastMiss: { at: 0 } };
  const night = new Date(2026, 11, 1, 23, 30).getTime();
  const s1 = review({}, card, true, night);
  assert.equal(nextText(card, s1, night), "내일");
  assert.ok(isDue(card, s1, new Date(2026, 11, 2, 7, 0).getTime()), "밤에 보고 다음 날 아침에 와도 나온다");
  let s = s1;
  for (let i = 0; i < 5; i++) s = review(s, card, true, night + i * 60000);
  assert.deepEqual(s[card.id], s1[card.id]);
  assert.equal(review(s1, card, false, night)[card.id].box, 0, "모르겠다고 하면 볼 날 전이어도 처음부터");
});

test("escapeHtml 은 따옴표도 바꾼다", () => {
  assert.equal(escapeHtml(`<b title="x">'`), "&lt;b title=&quot;x&quot;&gt;&#39;");
});
