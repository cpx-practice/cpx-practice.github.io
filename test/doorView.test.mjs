// 2026-12-08: 면담 화면 지시문(doorView.js). 워커 door 형식은 cpx-worker src/doorNote.js.  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";

// markdown.js 의 escapeHtml 은 document 로 이스케이프한다 — evalView.test.mjs 와 같은 작은 흉내.
globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { doorBodyHtml, doorSummary, vitalsText } = await import("../docs/doorView.js");

const door = {
  name: "안지영", age: 49, sex: "여", reason: "복통",
  vitals: { sbp: 146, dbp: 90, hr: 99, rr: 22, temp: 36.9 },
  task: "병력을 듣고 필요한 신체진찰을 한 뒤, 환자에게 추정 진단과 앞으로의 계획을 설명하세요.",
};

test("지시문: 환자·내원 사유·활력징후·과제", () => {
  const h = doorBodyHtml(door);
  assert.match(h, /안지영 \(49세, 여\)/);
  assert.match(h, /내원 사유<\/dt><dd>복통/);
  assert.match(h, /혈압 146\/90 mmHg · 맥박 99회\/분 · 호흡 22회\/분 · 체온 36.9℃/);
  assert.match(h, /과제/);
  assert.equal(doorSummary(door), "안지영 (49세, 여) · 복통");
});

test("지시문: 없으면 빈 문자열(예전 워커), 숨은 사정 주제는 첫마디 인용, 보호자 동반", () => {
  assert.equal(doorBodyHtml(null), "");
  assert.equal(doorSummary(undefined), "");
  const q = { name: "전정미", age: 40, sex: "여", reasonQuote: "머리가 <계속> 아파요." };
  assert.match(doorBodyHtml(q), /“머리가 &lt;계속&gt; 아파요\.”/);
  const kid = { name: "한서진", age: 1, sex: "남", reason: "발달 지연", companion: { relation: "어머니", answersForPatient: true } };
  assert.match(doorBodyHtml(kid), /어머니 동반 — 보호자가 대신 답합니다/);
  assert.equal(vitalsText(null), "");
});

test("나쁜 소식: 경과·전할 결과, 가족이 들으면 면담 대상", () => {
  const h = doorBodyHtml({ name: "권상현", age: 40, sex: "남", reason: "검사 결과 설명", visitor: true, background: "수술 4일 뒤", news: "재수술 필요", task: "결과를 알리고 앞으로의 계획을 설명하세요." });
  assert.match(h, /면담 대상<\/dt><dd>권상현 \(40세, 남\) · 환자의 보호자/);
  assert.match(h, /전할 결과<\/dt><dd>재수술 필요/);
  assert.doesNotMatch(h, /활력징후/);
});

test("접었을 때 활력징후 줄은 짧게, 값이 없으면 빈 문자열", async () => {
  const { vitalsShort } = await import("../docs/doorView.js");
  assert.equal(vitalsShort({ sbp: 150, dbp: 90, hr: 88, rr: 18, temp: 36.8 }), "혈압 150/90 · 맥박 88 · 호흡 18 · 체온 36.8℃");
  assert.equal(vitalsShort(undefined), "");
});
