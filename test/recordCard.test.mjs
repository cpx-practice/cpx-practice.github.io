// 2026-12-08 UX 개선: 기록 탭 상세를 결과 창과 같은 카드로(recordCardHtml), 경고 상자 중복 없애기, X·△ 줄의 "관련해 한 말",
// 옛 채점문 형식("도입 (O): …", "- intro: △ …") 읽기.  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { recordCardHtml, evalCardHtml, saidHtml } = await import("../docs/evalView.js");
const { parseTimingLine, timingLine } = await import("../docs/timing.js");
const { parseTranscript, buildTranscript } = await import("../docs/evalRecord.js");
const { parseEvalItems, stripEvalItems } = await import("../docs/export.js");

const MARKS = { intro: "O", hpi: "△", ice: "X", redflag: "X", pmh: "△", safety: "X", consent: "X", vitals: "O", pe1: "X", pe2: "X", rapport: "O", order: "O", empathy: "X", summary: "X", language: "O", closing: "O" };
const EVAL = [
  "걸린 시간: 병력청취 6분 2초 · 신체진찰 1분 · 마무리 30초 (합계 7분 32초, 환자 답을 기다린 시간 제외)",
  "",
  "빠지거나 어긋난 필수 검사: 목 강직, 안저검사",
  "",
  "## I. 병력청취 (History taking)",
  "1. 도입: O (자기소개 함)",
  "2. 주호소&현병력: △ (강도 안 물음)",
  "3. ICE: X (묻지 않음)",
  "",
  "잘한 점",
  "- 열린 질문으로 시작함",
].join("\n");

test("시간 줄을 다시 읽는다 (진찰 있음·없음, 없으면 null)", () => {
  const t = { history: 362, pe: 60, close: 30, hasPE: true, total: 452 };
  assert.deepEqual(parseTimingLine(timingLine(t)), t);
  const n = { history: 200, pe: 0, close: 40, hasPE: false, total: 240 };
  assert.deepEqual(parseTimingLine(timingLine(n)), { history: 240, pe: 0, close: 0, hasPE: false, total: 240 });
  assert.equal(parseTimingLine("총평"), null);
});

test("저장한 전사를 대화로 되살린다", () => {
  const h = [{ role: "user", text: "어디가 불편하세요?" }, { role: "assistant", text: "배가 아파요." }, { role: "user", text: "진찰" }, { role: "assistant", text: "(혈압 120/80)" }];
  assert.deepEqual(parseTranscript(buildTranscript(h)).map((x) => [x.role, x.text]), [["user", "어디가 불편하세요?"], ["assistant", "배가 아파요."], ["user", "진찰"], ["assistant", "혈압 120/80"]]);
});

test("기록 카드: 점수표·시간 막대·놓친 항목 필터, 필수 검사 경고는 한 번만", () => {
  const h = recordCardHtml({ r: { topic: "두통", marks: MARKS, totalScore: 46, grade: "미흡" }, evalText: EVAL, talk: parseTranscript("의사: 안녕하세요, 저는 의사 김민수입니다.\n\n환자: 네.") });
  assert.match(h, /46 \/ 100/);
  assert.match(h, /data-score-filter="missed"/);
  assert.match(h, /iv-time-bar/);
  assert.equal((h.match(/빠지거나 어긋난 필수 검사/g) || []).length, 1);
  assert.doesNotMatch(h, /걸린 시간:/);
  assert.match(h, /내가 한 말/);
  assert.equal(recordCardHtml({ r: { topic: "두통" }, evalText: EVAL }), null); // marks 없는 옛 기록
});

test("결과 창: record.missedRequired 상자와 채점문 첫 줄이 겹치지 않는다", () => {
  const h = evalCardHtml({ record: { total: 44, grade: "미흡", missedRequired: "임신 가능성 확인" }, mdText: "빠지거나 어긋난 필수 검사: 임신 가능성 확인\n\n잘한 점\n- 좋음", topic: "복통", scored: null, nextHtml: "", records: null, canStudy: false });
  assert.equal((h.match(/빠지거나 어긋난 필수 검사/g) || []).length, 1);
});

test("X·△ 줄의 학생 발화는 '관련해 한 말'과 한 줄 설명, O 는 '내가 한 말'", () => {
  const ev = { quotes: ["진찰 결과 압통이 있습니다"] };
  assert.match(saidHtml(ev, "X"), /관련해 한 말[\s\S]*채점 기준에는 못 미쳤습니다/);
  assert.match(saidHtml(ev, "△"), /일부만 인정됐습니다/);
  assert.match(saidHtml(ev, "O"), /내가 한 말/);
  assert.doesNotMatch(saidHtml({ note: "질문 5개" }, "X"), /못 미쳤습니다/);
});

test("옛 채점문 형식: '도입 (O): …', '- intro: △ …'·배점 제목도 표로 읽고 걷어 낸다", () => {
  const a = "1. 도입 (O): 자기소개 함\n2. [hpi] A. 준비와 인식 확인 + B. 소식 전달 (△): 모호함\n3. ICE (X): 없음\n4. [safety] E. 마무리 (X): 없음\n\n잘한 점\n- 좋음";
  assert.deepEqual(parseEvalItems(a).map((x) => [x.label, x.mark]), [["도입", "O"], ["주호소&현병력", "△"], ["ICE", "X"], ["Safety Netting", "X"]]);
  assert.equal(stripEvalItems(a).trim(), "잘한 점\n- 좋음");
  const b = "1. 도입 (5점)\n- intro: △ \"성함 확인해도 될까요?\"라고 물음\n\n2. ICE (6점)\n- ice: O 물음\n\n- empathy: X 없음\n- closing: O 함\n\n대화 확인으로 조정한 항목\n- ICE: O → △ (기대 질문 없음)";
  assert.deepEqual(parseEvalItems(b).map((x) => x.mark).slice(0, 4), ["△", "O", "X", "O"]);
  const left = stripEvalItems(b);
  assert.doesNotMatch(left, /intro:|도입 \(5점\)/);
  assert.match(left, /ICE: O → △/);
});
