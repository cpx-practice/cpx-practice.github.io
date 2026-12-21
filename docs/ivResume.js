// 진행 중인 면담 이어하기(2026-12-18 재점검) — 면담 도중 새로고침하거나 아이폰이 다른 앱에 다녀온 사이 페이지를
// 다시 불러오면 면담이 통째로 사라졌다(하루 몫 1회도 함께). 기본(키 없이) 면담은 환자 설정이 워커 KV 에 3시간 남아 있고
// 대화는 원래 브라우저가 서명과 함께 보내는 구조라, 대화·세션 번호만 이 브라우저(localStorage)에 두면 이어 갈 수 있다.
// 화면·Firestore 를 모르는 순수 함수만 둔다(test/ivResume.test.mjs). 저장·복원 연결은 interview.js.
export const RESUME_KEY = "cpx.iv.resume";
// 워커 세션 TTL(aiRoutes.js SESSION_TTL_SEC, 3시간)보다 조금 짧게 — 만료된 세션을 이어 가자고 권하지 않게.
export const RESUME_MAX_AGE_MS = (3 * 60 - 10) * 60 * 1000;
const MAX_TURNS_KEPT = 200;

/** 저장할 꼴로 정리한다. 이어 갈 수 없는 상태(본인 키 면담·모의고사·평가 끝)면 null. */
export function buildResumeState(s, now = Date.now()) {
  if (!s || !s.uid || !s.aiSessionId || !Array.isArray(s.history)) return null;
  const history = s.history
    .filter((h) => h && (h.role === "user" || h.role === "assistant") && typeof h.text === "string")
    .slice(-MAX_TURNS_KEPT)
    .map(({ role, text, at, raw, sig }) => ({ role, text, at: Number(at) || 0, ...(typeof raw === "string" ? { raw } : {}), ...(typeof sig === "string" ? { sig } : {}) }));
  return {
    v: 1,
    uid: String(s.uid),
    aiSessionId: String(s.aiSessionId),
    sessionId: String(s.sessionId || ""),
    freeModel: String(s.freeModel || ""),
    topicLabel: String(s.topicLabel || ""),
    speaker: s.speaker ?? null,
    door: s.door ?? null,
    exam: !!s.exam,
    timerMin: Number(s.timerMin) || 0,
    startedAt: Number(s.startedAt) || now,
    walkedOut: !!s.walkedOut,
    hints: Number(s.hints) || 0, // 힌트 본 횟수 — 새로고침하면 0 으로 돌아가 결과 창의 "힌트 n번"이 사라졌다(2026-12-22)
    history,
    savedAt: now,
  };
}

/**
 * 저장본을 읽어 이어 갈 수 있으면 돌려준다. 다른 계정·오래된·깨진 저장본은 null.
 * 마지막이 답을 못 받은 학생 말이면 대화에서 빼고 pendingText 로 돌려준다(입력칸에 다시 넣어 보내기만 하면 되게).
 */
export function readResumeState(rawJson, uid, now = Date.now()) {
  let s;
  try {
    s = JSON.parse(rawJson || "null");
  } catch {
    return null;
  }
  if (!s || s.v !== 1 || !uid || s.uid !== uid || !s.aiSessionId || !Array.isArray(s.history)) return null;
  if (!(now - Number(s.savedAt) < RESUME_MAX_AGE_MS) || !(now - Number(s.startedAt) < RESUME_MAX_AGE_MS)) return null;
  const history = s.history.slice();
  let pendingText = "";
  if (history.length && history[history.length - 1].role === "user") pendingText = history.pop().text;
  // 마지막 학생 말이 "평가"였으면 채점 결과를 받기 전에 끊긴 것 — 다시 보내면 되므로 입력칸에 "평가"를 돌려준다.
  return { ...s, history, pendingText };
}

/** 이어 가기 안내 문구 — 주제는 평가 전까지 가린다(무작위로 뽑힌 케이스를 미리 알면 안 된다). */
export function resumeSummary(s, now = Date.now()) {
  const min = Math.max(0, Math.round((now - Number(s.startedAt)) / 60000));
  const turns = (s.history || []).filter((h) => h.role === "user").length;
  const when = min < 1 ? "방금" : `${min}분 전`;
  return `${when} 시작한 면담이 끝나지 않았습니다 (내가 한 말 ${turns}개${s.exam ? " · 시험 모드" : ""}).`;
}
