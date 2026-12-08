// 영역별 걸린 시간 — 면담 대화의 시각(at)으로 병력청취·신체진찰·마무리에 쓴 시간을 나눈다.
// 화면·Firestore 를 모르므로 노드에서 그대로 검증한다(test/timing.test.mjs). interview.js 가 결과 창과 채점문에 붙인다.
//
// 환자(AI) 답을 기다린 시간은 뺀다 — 실제 시험에는 없는 시간이고, 무료 모델은 한 마디에 몇 초씩 걸려
// 40마디면 몇 분이 늘어난다. 학생이 읽고 생각하고 말한 시간만 남긴다.
//
// 구간 나누기 (학생 말 기준):
//   병력청취: 면담 시작 ~ "진찰" 신호(또는 진찰 동작 말) 직전
//   신체진찰: 진찰 시작 ~ 마지막 진찰 동작까지 (진찰 동작 = 진찰 말에 환자 쪽이 괄호 소견으로 답한 마디)
//   마무리:   마지막 진찰 동작 다음 말 ~ "평가"
// 진찰을 하지 않은 면담은 병력청취와 마무리를 가르지 않고 "문진·마무리" 하나로 센다.
import { CHECKS, CUE, PAREN_EXAM } from "./scoring.js";

const PE_CUE = /^\s*진찰\s*$/;
const EVAL_CUE = /^\s*평가\s*$/;
// 답 가운데 괄호로만 된 줄 — 진찰 소견(서술자). evalRecord.js transcriptReply 와 같은 기준.
const FINDING_LINE = /^\s*[(（][^()（）]*[)）]\s*$/m;

/**
 * history: [{role, text, at}] (at = Date.now() 밀리초). startedAt: 면담을 시작한 시각, endAt: "평가"를 보낸 시각.
 * 돌려주는 값은 초 단위 { history, pe, close, total, hasPE }. 시각이 없거나 거꾸로면 null.
 */
export function phaseTimes(history, startedAt, endAt) {
  if (!Array.isArray(history) || !Number.isFinite(startedAt) || !Number.isFinite(endAt) || endAt <= startedAt) return null;
  // "평가" 신호 앞까지만 본다.
  const cut = history.findIndex((h) => h.role === "user" && EVAL_CUE.test(String(h.text || "")));
  const talk = (cut >= 0 ? history.slice(0, cut) : history).filter((h) => Number.isFinite(h.at));
  // 학생 말마다 [시각, 그 말에 답이 온 시각, 답 내용]
  const turns = [];
  talk.forEach((h, i) => {
    if (h.role !== "user") return;
    const next = talk[i + 1];
    const reply = next && next.role === "assistant" ? next : null;
    turns.push({ text: String(h.text || ""), at: h.at, replyAt: reply ? reply.at : null, reply: reply ? String(reply.text || "") : "" });
  });
  if (!turns.length) return null;

  const peStart = turns.findIndex((t) => PE_CUE.test(t.text) || PAREN_EXAM.test(t.text));
  let lastAct = -1;
  if (peStart >= 0) {
    turns.forEach((t, i) => {
      if (i < peStart || CUE.test(t.text)) return;
      const acted = CHECKS.examAct.test(t.text) || PAREN_EXAM.test(t.text);
      if (acted && FINDING_LINE.test(t.reply)) lastAct = i;
    });
    if (lastAct < peStart) lastAct = peStart;
  }
  const phaseOf = (i) => (peStart < 0 || i < peStart ? "history" : i <= lastAct ? "pe" : "close");

  const out = { history: 0, pe: 0, close: 0 };
  let prevEnd = startedAt;
  turns.forEach((t, i) => {
    // 이 말을 하기까지(읽고·생각하고·입력한 시간)는 이 말의 구간에 넣는다.
    out[phaseOf(i)] += Math.max(0, t.at - prevEnd);
    prevEnd = Number.isFinite(t.replyAt) && t.replyAt >= t.at ? t.replyAt : t.at;
  });
  // 마지막 답을 받은 뒤 "평가"를 누르기까지 — 마지막 말의 구간.
  out[phaseOf(turns.length - 1)] += Math.max(0, endAt - prevEnd);

  const sec = (ms) => Math.round(ms / 1000);
  const r = { history: sec(out.history), pe: sec(out.pe), close: sec(out.close), hasPE: peStart >= 0 };
  r.total = r.history + r.pe + r.close;
  return r;
}

/** 초 → "6분 42초" ("42초", "6분"). */
export function fmtDuration(s) {
  const n = Math.max(0, Math.round(Number(s) || 0));
  const m = Math.floor(n / 60);
  const r = n % 60;
  if (!m) return `${r}초`;
  return r ? `${m}분 ${r}초` : `${m}분`;
}

/** [이름, 초] 목록. 진찰을 안 했으면 문진·마무리 하나. */
export function phaseParts(t) {
  if (!t) return [];
  return t.hasPE
    ? [["병력청취", t.history], ["신체진찰", t.pe], ["마무리", t.close]]
    : [["문진·마무리", t.history + t.close]];
}

export const TIME_LINE_PREFIX = "걸린 시간:";

/** 채점문 맨 앞에 붙이는 한 줄 — 기록 탭에서 다시 열어도 보이게 채점문에 남긴다. */
export function timingLine(t) {
  if (!t || !t.total) return "";
  const parts = phaseParts(t).map(([n, s]) => `${n} ${fmtDuration(s)}`).join(" · ");
  return `${TIME_LINE_PREFIX} ${parts} (합계 ${fmtDuration(t.total)}, 환자 답을 기다린 시간 제외)`;
}

/** 채점문에서 그 한 줄을 걷어 낸다 — 결과 창은 같은 내용을 막대로 따로 그린다. */
export function stripTimingLine(md) {
  return String(md || "")
    .split("\n")
    .filter((l) => !l.trim().startsWith(TIME_LINE_PREFIX))
    .join("\n")
    .replace(/^\n+/, "");
}

/** "6분 42초" → 402. 못 읽으면 null. */
function parseDuration(t) {
  const m = String(t || "").match(/^\s*(?:(\d+)\s*분)?\s*(?:(\d+)\s*초)?\s*$/);
  if (!m || (m[1] == null && m[2] == null)) return null;
  return Number(m[1] || 0) * 60 + Number(m[2] || 0);
}

/**
 * 채점문의 "걸린 시간:" 줄을 다시 phaseTimes 모양으로 — 기록 탭에서 다시 열 때 막대를 그리려고.
 * 줄이 없거나 못 읽으면 null.
 */
export function parseTimingLine(md) {
  const line = String(md || "").split("\n").map((l) => l.trim()).find((l) => l.startsWith(TIME_LINE_PREFIX));
  if (!line) return null;
  const body = line.slice(TIME_LINE_PREFIX.length).replace(/\(합계[^)]*\)\s*$/, "").trim();
  const got = {};
  for (const part of body.split(/\s+·\s+/).map((x) => x.trim()).filter(Boolean)) {
    const m = part.match(/^(병력청취|신체진찰|마무리|문진·마무리)\s+(.+)$/);
    if (!m) continue;
    const sec = parseDuration(m[2]);
    if (sec == null) return null;
    got[m[1]] = sec;
  }
  if ("문진·마무리" in got) {
    const history = got["문진·마무리"];
    return history ? { history, pe: 0, close: 0, hasPE: false, total: history } : null;
  }
  if (!("병력청취" in got)) return null;
  const t = { history: got["병력청취"], pe: got["신체진찰"] || 0, close: got["마무리"] || 0, hasPE: true };
  t.total = t.history + t.pe + t.close;
  return t.total ? t : null;
}
