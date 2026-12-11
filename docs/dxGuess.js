// "내가 생각한 진단" — 학생이 평가 전에 적은 추정 진단을 결과 창에서 이 케이스의 진단과 나란히 보여 준다(2026-12-11).
// 채점문 맨 앞 두 줄로 저장해 기록 탭에서 다시 열어도 보인다(Firestore 규칙 변경 없음, "걸린 시간:" 줄과 같은 방식).
// 점수에는 넣지 않는다. 진단 이름은 표기가 여러 가지라 "일치"는 겹치는 이름이 있을 때만 붙이고, 틀렸다고 단정하지 않는다.
import { escapeHtml as esc } from "./markdown.js";

export const GUESS_PREFIX = "내가 생각한 진단:";
export const ACTUAL_PREFIX = "이 케이스의 진단:";

/** 채점문 앞에 붙일 줄. 추정이 없으면 "". */
export function dxGuessLines(guess, actual) {
  const g = String(guess || "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (!g) return "";
  const a = String(actual || "").replace(/\s+/g, " ").trim();
  return `${GUESS_PREFIX} ${g}` + (a ? `\n${ACTUAL_PREFIX} ${a}` : "");
}

const lineOf = (md, prefix) => {
  const line = String(md || "").split("\n").find((l) => l.trim().startsWith(prefix));
  return line ? line.trim().slice(prefix.length).trim() : "";
};
/** 채점문에서 {guess, actual}. 없으면 빈 문자열. */
export function parseDxGuess(md) {
  return { guess: lineOf(md, GUESS_PREFIX), actual: lineOf(md, ACTUAL_PREFIX) };
}
/** 결과 창 본문에서 두 줄을 뺀다(상자로 따로 그린다). */
export function stripDxGuess(md) {
  return String(md || "")
    .split("\n")
    .filter((l) => !l.trim().startsWith(GUESS_PREFIX) && !l.trim().startsWith(ACTUAL_PREFIX))
    .join("\n")
    .replace(/^\n+/, "");
}

// 괄호 속 영문·약어와 띄어쓰기를 걷고 비교한다. "메니에르병(Ménière's disease)" ≈ "메니에르 병".
const norm = (s) => String(s || "").toLowerCase().replace(/\([^)]*\)|（[^）]*）/g, "").replace(/[\s·.,'"’-]/g, "").replace(/(병|증|질환)$/, "");
/** 추정 가운데 이 케이스의 진단과 겹치는 이름이 있는가. */
export function guessMatches(guess, actual) {
  const a = norm(actual);
  if (a.length < 2) return false;
  return String(guess || "")
    .split(/[,，、/;]|\s또는\s|\s혹은\s/)
    .map(norm)
    .some((g) => g.length >= 2 && (a.includes(g) || g.includes(a)));
}

/** 결과 창 상자. 추정이 없으면 "". */
export function dxGuessHtml({ guess, actual }) {
  if (!guess) return "";
  const hit = actual && guessMatches(guess, actual);
  return (
    `<div class="iv-dxguess">` +
    `<div class="iv-dxguess-row"><span class="iv-dxguess-k">내가 생각한 진단</span><span>${esc(guess)}</span></div>` +
    (actual
      ? `<div class="iv-dxguess-row"><span class="iv-dxguess-k">이 케이스의 진단</span><span><b>${esc(actual)}</b>${hit ? ` <span class="iv-dxguess-hit">일치</span>` : ""}</span></div>`
      : `<div class="iv-dxguess-row hint">이 케이스의 진단은 아래 임상추론 코칭의 감별진단 칸에서 확인하세요.</div>`) +
    `</div>`
  );
}
