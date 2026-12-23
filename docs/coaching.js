// 채점문의 "임상추론 코칭" — 점수와 별개로 감별진단·검사·처치·설명을 짚는 짧은 조언(2026-12-09).
// 워커 평가 프롬프트(src/interviewPrompt.js coachingGuide)가 아래 모양으로 쓴다:
//   임상추론 코칭
//   감별진단: …
//   검사: …
//   처치·설명: …
//   놓친 단서: 환자가 "꺼낸 말" — 이어 물었어야 할 것   (2026-12-19 추가, 인용한 환자 말을 대화 줄과 잇는다)
//   다음엔: "다음 면담에서 말할 문장" — 이유   (2026-12-14 추가)
// 결과 창은 이 부분을 채점문에서 떼어 따로 상자로 그린다. 예전 기록처럼 없으면 아무것도 그리지 않는다.
import { escapeHtml as esc } from "./markdown.js";

export const COACHING_LABELS = ["감별진단", "검사", "처치·설명", "놓친 단서", "다음엔"];

// 제목 줄: "임상추론 코칭", "4. 임상추론 코칭", "## 임상추론 코칭", "**임상추론 코칭**:" 등.
const HEAD = /^[ \t>#*]*(?:\d+[.)]\s*)?(?:\*\*)?\s*임상\s*추론\s*코칭\s*(?:\*\*)?\s*[:：]?\s*(?:\*\*)?\s*$/;
// 칸 줄: 목록 기호·번호·굵은 글씨가 붙어도, 칸 이름이 조금 달라도("감별 진단", "검사 계획", "처치 및 설명") 받는다.
const ROW = /^[ \t>]*(?:[-*•]\s+|\d+[.)]\s+)?(?:\*\*)?\s*(감별\s*진단|검사(?:\s*계획)?|(?:처치|치료)\s*(?:[·ㆍ/,]|및|와|과)?\s*설명|처치|치료|놓친\s*단서|다음\s*(?:엔|에는|면담(?:에서|엔)?|번(?:엔|에는)?))\s*(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.*)$/;
// 코칭 뒤에 이어질 수 있는 다른 제목 — 여기서 멈춘다.
const STOP = /^[ \t>#*]*(?:\d+[.)]\s*)?(?:\*\*)?\s*(?:잘한\s*점|개선점|대화 확인으로 조정|복습|```)/;

function canon(name) {
  const n = name.replace(/\s+/g, "");
  if (n.startsWith("감별")) return "감별진단";
  if (n.startsWith("검사")) return "검사";
  if (n.startsWith("다음")) return "다음엔";
  if (n.startsWith("놓친")) return "놓친 단서";
  return "처치·설명";
}

/**
 * 채점문에서 코칭 부분을 찾는다. { rows: [{label, text}], rest: 코칭을 뺀 채점문 }.
 * 제목은 있는데 칸을 하나도 못 읽었으면 rows 는 비고 rest 는 원문 그대로다(채점문에 글로 남는다).
 */
export function splitCoaching(md) {
  const lines = String(md || "").split("\n");
  const at = lines.findIndex((l) => HEAD.test(l));
  if (at < 0) return { rows: [], rest: String(md || "") };
  const rows = [];
  let end = at + 1;
  for (; end < lines.length; end++) {
    const l = lines[end];
    if (STOP.test(l)) break;
    if (!l.trim()) {
      // 칸 사이에 빈 줄을 넣는 채점문도 있다 — 다음 글 줄이 코칭 칸이면 이어 읽는다.
      if (rows.length && !ROW.test(lines.slice(end).find((x) => x.trim()) || "")) break;
      continue;
    }
    // "4. 임상추론 코칭" 바로 아래에 "임상추론 코칭"을 한 번 더 쓰는 채점문(Gemma, 2026-12-12·12-14 실면담)이 있었다 —
    // 둘째 제목에서 멈춰 코칭 상자가 아예 안 그려졌다. 칸을 읽기 전의 제목 줄은 건너뛴다.
    if (!rows.length && HEAD.test(l)) continue;
    const m = ROW.exec(l);
    if (m) rows.push({ label: canon(m[1]), text: m[2].replace(/\*\*/g, "").trim() });
    else if (rows.length) rows[rows.length - 1].text += " " + l.replace(/\*\*/g, "").trim();
    else break;
  }
  const kept = rows.filter((r) => r.text);
  if (!kept.length) return { rows: [], rest: String(md || "") };
  const rest = lines.slice(0, at).concat(lines.slice(end)).join("\n").replace(/\n{3,}/g, "\n\n").replace(/\s+$/, "");
  return { rows: kept, rest };
}

// "놓친 단서" 칸의 따옴표 인용이 대화의 어느 환자 말인지 — 띄어쓰기·문장부호는 무시하고 찾는다.
const norm = (t) => String(t || "").replace(/[\s.,!?~…·"'“”‘’()]/g, "");
function cueQuote(rows, talk) {
  const r = (rows || []).find((x) => x.label === "놓친 단서");
  if (!r || !Array.isArray(talk) || !talk.length) return null;
  for (const m of r.text.matchAll(/["“]([^"“”]{4,}?)["”]|[‘「]([^‘’「」]{4,}?)[’」]|(?<![가-힣A-Za-z])'([^'\n]{4,}?)'/g)) {
    const q = norm(m[1] || m[2] || m[3]);
    if (q.length < 4) continue;
    const turn = talk.findIndex((h) => h.role !== "user" && norm(h.text).includes(q));
    if (turn >= 0) return { turn, quote: m[0], row: r };
  }
  return null;
}

/** "놓친 단서"가 가리키는 대화 자리(talk 안 번호). 못 찾으면 null — 대화 다시 보기·문진 전사에서 그 줄에 표시한다. */
export function missedCueTurn(rows, talk) {
  const c = cueQuote(rows, talk);
  return c ? c.turn : null;
}

/** 결과 창의 코칭 상자. 칸이 없으면 "". talk 를 주면 "놓친 단서"의 인용을 누를 수 있게(data-turn) 한다. */
export function coachingHtml(rows, { talk = null } = {}) {
  if (!rows || !rows.length) return "";
  const cue = cueQuote(rows, talk);
  const textHtml = (r) => {
    if (!cue || cue.row !== r) return esc(r.text);
    const at = r.text.indexOf(cue.quote);
    return (
      esc(r.text.slice(0, at)) +
      `<button type="button" class="iv-said-q" data-turn="${cue.turn}" title="대화에서 이 말 보기">${esc(cue.quote)}</button>` +
      esc(r.text.slice(at + cue.quote.length))
    );
  };
  const body = rows
    .map((r) => `<div class="iv-coach-row${r.label === "놓친 단서" ? " cue" : ""}"><div class="iv-coach-label">${esc(r.label)}</div><div class="iv-coach-text">${textHtml(r)}</div></div>`)
    .join("");
  return (
    `<div class="iv-coach"><div class="iv-coach-head"><b>임상추론 코칭</b><span class="hint">점수와 별개인 조언</span></div>` +
    `${body}</div>`
  );
}
