// 영역별 걸린 시간(timing.js).  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { phaseTimes, fmtDuration, timingLine, stripTimingLine, phaseParts } from "../docs/timing.js";

// 초 단위로 대화를 만든다: [역할, 말, 보낸 시각(초)]
const T0 = 1_000_000;
const conv = (rows) => rows.map(([role, text, s]) => ({ role, text, at: T0 + s * 1000 }));

test("병력·진찰·마무리로 나누고 환자 답을 기다린 시간은 뺀다", () => {
  const h = conv([
    ["user", "안녕하세요, 저는 의사 김민수입니다.", 10], // 시작 후 10초
    ["assistant", "네, 안녕하세요.", 15], // 5초 대기 (빼는 시간)
    ["user", "어디가 불편해서 오셨어요?", 25],
    ["assistant", "배가 아파서요.", 30],
    ["user", "진찰", 40], // 진찰 시작
    ["assistant", "(환자가 침대에 눕습니다.)", 42],
    ["user", "배를 눌러 보겠습니다.", 52],
    ["assistant", "(오른쪽 아랫배 압통이 있습니다.)", 55],
    ["user", "검사 결과 보고 다시 설명드릴게요. 심해지면 바로 오세요.", 75], // 마무리
    ["assistant", "네, 알겠습니다.", 80],
    ["user", "평가", 90],
  ]);
  const t = phaseTimes(h, T0, T0 + 90 * 1000);
  // 병력: 0→10, 15→25 = 20초 / 진찰: 30→40, 42→52 = 20초 / 마무리: 55→75, 80→90 = 30초
  assert.deepEqual(t, { history: 20, pe: 20, close: 30, total: 70, hasPE: true });
  assert.deepEqual(phaseParts(t).map(([n]) => n), ["병력청취", "신체진찰", "마무리"]);
});

test("진찰 동작 말에 괄호 소견이 오지 않으면(마무리 설명) 진찰로 세지 않는다", () => {
  const h = conv([
    ["user", "진찰", 10],
    ["assistant", "(환자가 앉습니다.)", 11],
    ["user", "청진하겠습니다.", 20],
    ["assistant", "(폐음은 깨끗합니다.)", 22],
    ["user", "심장 쪽 문제일 수 있어 검사를 해 보겠습니다.", 40], // '심장'이 진찰 낱말이지만 환자 답이 말이라 마무리
    ["assistant", "네.", 41],
    ["user", "평가", 50],
  ]);
  const t = phaseTimes(h, T0, T0 + 50 * 1000);
  assert.equal(t.pe, 10 + 9); // 0→10, 11→20
  assert.equal(t.close, 18 + 9); // 22→40, 41→50
});

test("진찰을 안 했으면 문진·마무리 하나로, 시각이 없으면 null", () => {
  const h = conv([
    ["user", "안녕하세요", 5],
    ["assistant", "네", 6],
    ["user", "평가", 20],
  ]);
  const t = phaseTimes(h, T0, T0 + 20 * 1000);
  assert.equal(t.hasPE, false);
  assert.deepEqual(phaseParts(t), [["문진·마무리", 19]]);
  assert.equal(phaseTimes(h, NaN, T0), null);
  assert.equal(phaseTimes([{ role: "user", text: "평가" }], T0, T0 + 1000), null);
});

test("시간 글자와 채점문 한 줄", () => {
  assert.equal(fmtDuration(402), "6분 42초");
  assert.equal(fmtDuration(42), "42초");
  assert.equal(fmtDuration(120), "2분");
  const line = timingLine({ history: 402, pe: 159, close: 132, total: 693, hasPE: true });
  assert.equal(line, "걸린 시간: 병력청취 6분 42초 · 신체진찰 2분 39초 · 마무리 2분 12초 (합계 11분 33초, 환자 답을 기다린 시간 제외)");
  assert.equal(stripTimingLine(`${line}\n\n총평: 좋음`), "총평: 좋음");
  assert.equal(timingLine(null), "");
});
