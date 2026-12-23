// 면담 답에서 채점 기록을 꺼내고, 저장할 문서(records·recordDetails)를 만드는 순수 함수들.
// 화면·Firestore 를 모르므로 노드에서 그대로 검증한다(test/evalRecord.test.mjs). 실제 저장은 interview.js 의 saveRecord.
import { cleanMarks } from "./scoring.js";

// 전사용 — 환자 답 가운데 괄호로만 된 줄은 진찰 소견(서술자)이라 "진찰:"로, 나머지는 "환자:"로 붙인다.
export function transcriptReply(text) {
  const out = [];
  let said = [];
  const flush = () => {
    while (said.length && !said[said.length - 1].trim()) said.pop();
    if (said.length) out.push(`환자: ${said.join("\n")}`);
    said = [];
  };
  for (const line of String(text || "").split("\n")) {
    const m = line.trim().match(/^[(（]([^()（）]*)[)）]$/);
    if (m) {
      flush();
      out.push(`진찰: ${m[1].trim()}`);
    } else if (line.trim() || said.length) said.push(line);
  }
  flush();
  return out.join("\n") || "환자: ";
}

// 지문·소견 괄호는 두고, 학생·규칙·역할을 말하는 괄호만 지운다.
const META_NOTE = /\([^()]*(학생|질문은|역할|규칙|시뮬레이션|프롬프트)[^()]*\)\s*/g;
export function stripMetaNotes(text) {
  return String(text || "").replace(META_NOTE, "").trim();
}

/** 답 안의 ```cpx-record``` JSON. 없거나 못 읽으면 null. 울타리가 json 이거나 끝 쉼표가 남은 것까지는 읽는다(워커 evalAudit.js readRecord 와 같은 기준). */
export function extractRecord(text) {
  const m = /```(?:cpx-record|json)\s*([\s\S]*?)(?:```|$)/.exec(text || "");
  if (!m) return null;
  try {
    const r = JSON.parse(m[1].trim().replace(/,(\s*[}\]])/g, "$1"));
    return r && typeof r === "object" && !Array.isArray(r) ? r : null;
  } catch {
    return null;
  }
}
export function stripRecordBlock(text) {
  return (text || "").replace(/```(?:cpx-record|json)[\s\S]*?(?:```|$)/, "").trim();
}

// 평가처럼 생긴 답인지 — 기록 블록 없이 즉흥 평가문을 환자 말풍선에 쓰는 일도 있었다.
// cpx-worker/src/aiLimits.js 의 looksLikeEvaluation 과 같은 기준이다.
const EVAL_MARKERS = ["평가를 시작", "채점", "CPX", "병력청취", "병력 청취", "PPI", "잘한 점", "개선점", "총점", "Safety Netting", "신체 진찰 (", "종합 의견"];
export function looksLikeEvaluation(t) {
  if (extractRecord(t)) return true;
  return EVAL_MARKERS.filter((m) => String(t || "").includes(m)).length >= 2;
}

/** 문진·진찰 전사. 학생이 "평가"를 입력하기 전까지만 — 그 뒤의 채점문은 "채점 결과"에 따로 저장된다. */
export function buildTranscript(history) {
  const cut = history.findIndex((h) => h.role === "user" && /^\s*평가\s*$/.test(h.text));
  return (cut >= 0 ? history.slice(0, cut) : history)
    .map((h) => (h.role === "user" ? `의사: ${h.text}` : transcriptReply(h.text)))
    .join("\n\n");
}

/**
 * buildTranscript 로 저장한 전사를 다시 [{role, text}] 로 — 기록 탭에서 "내가 한 말"을 다시 찾을 때 쓴다.
 * "의사:" 로 시작하는 문단은 학생, 나머지(환자:·진찰:)는 환자 쪽 답으로 본다.
 */
export function parseTranscript(script) {
  const out = [];
  for (const block of String(script || "").split(/\n{2,}/)) {
    const t = block.trim();
    if (!t) continue;
    const m = t.match(/^의사:\s*([\s\S]*)$/);
    // line 은 전사에 적힌 그대로("환자:"·"진찰:" 포함) — 기록 상세의 문진 전사 탭이 이 순서·자리로 줄을 그린다(evalView talkHtml).
    // 면담 중 대화의 raw 는 서명용 원문이라 이름을 피했다.
    if (m) out.push({ role: "user", text: m[1].trim(), line: t });
    else out.push({ role: "assistant", text: t.replace(/^(환자|진찰):\s*/, ""), line: t });
  }
  return out;
}

/**
 * 저장할 두 문서. createdAt 은 호출하는 쪽이 서버 시각(serverTimestamp)을 넘긴다 — 규칙이 서버 시각만 받는다.
 * chunk 는 긴 글을 조각내는 함수(image.js chunkText).
 */
// AI 가 쓴 글이 규칙(firestore.rules records) 한도를 넘거나 글이 아니면 기록 전체가 거절된다 — 길이·모양을 맞춘다.
const text = (v, max) => String(Array.isArray(v) ? v.join(" ") : v ?? "").slice(0, max);
export function buildRecordDocs({ uid, record, evalText, script, consent, topicLabel, sessionId, aiModel, createdAt, chunk }) {
  const detail = { uid, createdAt };
  if (evalText) detail.evaluationChunks = chunk(evalText);
  if (consent && script) detail.transcriptChunks = chunk(script);

  const rec = {
    uid,
    source: "web",
    topic: text(record.topic, 100) || topicLabel || "무작위",
    grade: text(record.grade, 40),
    note: text(record.summary, 2000),
    hasEvaluation: !!evalText,
    hasTranscript: !!(consent && script),
    sessionId: sessionId || "",
    aiModel,
    createdAt,
  };
  if (typeof record.total === "number") rec.totalScore = record.total;
  if (typeof record.history === "number") rec.historyScore = record.history;
  if (typeof record.pe === "number") rec.peScore = record.pe;
  if (typeof record.ppi === "number") rec.ppiScore = record.ppi;
  // 항목별 표시(대화 확인으로 조정한 뒤의 값) — 홈 화면의 "자주 깎이는 항목" 추천에 쓴다.
  const marks = cleanMarks(record.marks);
  if (marks) rec.marks = marks;
  return { detail, rec };
}
