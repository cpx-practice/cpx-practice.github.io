// 면담 지시문 — 실제 CPX 처럼 진료실에 들어가면 보이는 환자 정보. 워커(cpx-worker src/doorNote.js)가 면담 시작 응답의 door 로 준다.
// 2026-12-08 사용자 요청: 문 앞에서 따로 읽는 화면이 아니라, 면담 화면 안에서 시간이 흐르는 채로 본다.
// 상태·DOM 을 모르는 순수 함수라 노드에서 그대로 검증한다(test/doorView.test.mjs).
import { escapeHtml as esc } from "./markdown.js";

/** "안지영 (49세, 여)" — 이름이 없으면 나이·성별만. */
export function doorWho(d) {
  if (!d) return "";
  const bits = [d.age ? `${d.age}세` : "", d.sex || ""].filter(Boolean).join(", ");
  return [d.name || "", bits ? `(${bits})` : ""].filter(Boolean).join(" ");
}

/** 접었을 때 한 줄 — 누구. 내원 사유는 싣지 않는다(학생이 환자에게 물어 알아낸다, 2026-12-08 사용자 결정). */
export function doorSummary(d) {
  return d ? doorWho(d) : "";
}

// 활력징후 한 항목(“SpO2 97%”) 안에서는 줄을 바꾸지 않는다 — 폰에서 "SpO2 / 97%"처럼 값만 다음 줄로 떨어졌다(2026-12-18 재점검).
// 항목 사이(" · ")에서만 줄이 바뀌게 항목 안의 띄어쓰기를 줄바꿈 없는 공백으로 바꾼다.
const keepTogether = (parts) => parts.map((p) => p.replace(/ /g, "\u00a0")).join(" · ");

export function vitalsText(v) {
  if (!v) return "";
  const parts = [];
  if (v.sbp != null && v.dbp != null) parts.push(`혈압 ${v.sbp}/${v.dbp} mmHg`);
  if (v.hr != null) parts.push(`맥박 ${v.hr}회/분`);
  if (v.rr != null) parts.push(`호흡 ${v.rr}회/분`);
  if (v.temp != null) parts.push(`체온 ${v.temp}℃`);
  // 산소포화도는 시나리오에 있을 때만 워커가 싣는다(2026-12-09 — 평가 보정이 보는 값과 학생이 보는 값을 맞춤).
  if (v.spo2 != null) parts.push(`산소포화도 ${v.spo2}%`);
  return keepTogether(parts);
}

/** 접었을 때 둘째 줄 — 단위 없이 짧게 ("혈압 150/90 · 맥박 88 · 호흡 18 · 체온 36.8℃"). */
export function vitalsShort(v) {
  if (!v) return "";
  const parts = [];
  if (v.sbp != null && v.dbp != null) parts.push(`혈압 ${v.sbp}/${v.dbp}`);
  if (v.hr != null) parts.push(`맥박 ${v.hr}`);
  if (v.rr != null) parts.push(`호흡 ${v.rr}`);
  if (v.temp != null) parts.push(`체온 ${v.temp}℃`);
  if (v.spo2 != null) parts.push(`SpO2 ${v.spo2}%`);
  return keepTogether(parts);
}

/**
 * 지시문 본문(접는 상자 안) HTML. 내원 사유·과제는 예전 워커가 보내도 싣지 않는다 — 주호소는 학생이 물어서 알아낸다.
 * door 가 없으면 빈 문자열 — 예전 워커 응답이면 지시문 칸을 숨긴다. */
export function doorBodyHtml(d) {
  if (!d) return "";
  const row = (k, v) => (v ? `<div class="iv-door-row"><dt>${esc(k)}</dt><dd>${v}</dd></div>` : "");
  const who = esc(doorWho(d));
  const comp = d.companion
    ? `${esc(d.companion.relation || "보호자")} 동반${d.companion.answersForPatient ? " — 보호자가 대신 답합니다" : ""}`
    : "";
  return (
    `<dl class="iv-door-list">` +
    // 나쁜 소식에서 결과를 듣는 사람이 환자의 가족이면 "면담 대상"으로 적는다.
    (d.visitor ? row("면담 대상", `${who} · 환자의 보호자`) : row("환자", who)) +
    row("동반", comp) +
    row("경과", d.background ? esc(d.background) : "") +
    row("동행", d.withWhom ? esc(d.withWhom) : "") +
    row("전할 결과", d.news ? esc(d.news) : "") +
    row("활력징후", esc(vitalsText(d.vitals))) +
    `</dl>`
  );
}
