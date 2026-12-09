// 친구 연습 채점 모드(2026-12-09) — 화면 HTML 과 기록 모양을 만드는 순수 함수. 상태·DOM 을 모르므로 노드에서 검증한다
// (test/friendView.test.mjs). 화면 동작은 friend.js, 학생 기기 화면은 door.html·door.js.
//
// 친구 둘(셋)이 의사·환자 역할극을 하고, 환자 역(또는 관찰자) 기기에서 공통 채점표 16칸을 눌러 채점한다. AI 는 쓰지 않는다.
// 점수 계산은 AI 면담과 같은 scoring.js(scoreRecord)를 그대로 쓴다.
import { escapeHtml as esc } from "./markdown.js";
import { SECTIONS, scoreRecord, FRIEND_MODEL } from "./scoring.js";

// 해당없음(N)을 고를 수 있는 칸 — scoring.js NA_ALLOWED 와 같다(신체진찰만).
export const NA_KEYS = new Set(["consent", "vitals", "pe1", "pe2"]);
export const PE_KEYS = ["consent", "vitals", "pe1", "pe2"];

// 칸마다 무엇을 보면 되는지 한 줄 — 워커 interviewPrompt.js 의 공통 채점표(CHECKLIST)를 사람이 보기 좋게 줄였다.
export const ITEM_HINTS = {
  intro: "자기소개, 환자 확인(성함 등), 열린 질문으로 시작",
  hpi: "발병 시기·경과·위치·방사·악화/완화·강도·동반 증상·과거 유사 증상",
  ice: "원인에 대한 생각·가장 걱정되는 것·바라는 것을 직접 물었나 (환자가 먼저 말한 것은 제외)",
  redflag: "이 주제의 위험 신호 질문 + 전신 증상(체중감소·발열·야간 발한)",
  pmh: "과거력·수술력, 약·알레르기, 가족력, 사회력(술·담배·직업), 해당하면 월경·산과력",
  safety: "추정 진단·검사·치료 설명, 나빠지면 어떻게 할지, 다시 올 기준",
  consent: "진찰 전에 무엇을 할지 설명하고 동의를 구했나",
  vitals: "활력징후 확인. 이상 값이 있는데 전혀 다루지 않으면 △",
  pe1: "이 주제의 핵심 진찰 (아래 '이 주제 세부 기준'의 신체진찰)",
  pe2: "핵심 진찰 두 번째. 핵심 진찰이 하나뿐인 주제면 해당없음",
  rapport: "편안하게 대함, 호칭·눈맞춤, 불편한지 살핌",
  order: "열린 질문 → 닫힌 질문, 한 번에 하나씩",
  empathy: "끊지 않고 듣고, 감정에 공감을 표현",
  summary: "병력을 요약해 확인, 진찰 뒤 결과 요약",
  language: "의학 용어 없이 쉬운 말",
  closing: "마무리 인사",
};

// 나쁜 소식 전하기(12) — 공통 칸을 SPIKES 항목으로 바꿔 읽는다(워커 BAD_NEWS_CHECKLIST 와 같은 대응, 배점은 그대로).
export const BAD_NEWS_ITEMS = {
  hpi: ["준비·인식 확인과 소식 전달", "환경·동석자 확인, 무엇을 알고 있는지 묻기, 미리 예고하고 쉬운 말로 분명히 전하기"],
  redflag: ["감정 반응", "감정을 알아채고 공감, 침묵을 견디기"],
  pmh: ["시나리오별 핵심 내용", "환자 카드 '상황'의 전할 소식을 빠짐없이, 환자 탓이 아님을 분명히"],
  safety: ["마무리", "다음 계획과 일정, 지지 약속, 질문 받기"],
};

/** 채점표에 보일 칸 목록 [{ key, label, pts, hint, section, sectionTitle }]. */
export function checklistItems({ badNews = false } = {}) {
  const out = [];
  for (const sec of SECTIONS) {
    for (const [key, label, pts] of sec.items) {
      const alt = badNews ? BAD_NEWS_ITEMS[key] : null;
      out.push({ key, label: alt ? alt[0] : label, pts, hint: alt ? alt[1] : ITEM_HINTS[key] || "", section: sec.key, sectionTitle: sec.title });
    }
  }
  return out;
}

/** 진찰이 없는 주제는 신체진찰 칸을 해당없음으로 채워 둔다(AI 면담과 같다). */
export function initialMarks({ noPE = false } = {}) {
  const m = {};
  if (noPE) for (const k of PE_KEYS) m[k] = "N";
  return m;
}

/** 환자 역이 읽는 카드 (워커 friendCard.js 의 { sections:[{title, rows, note}] }). 진단 칸은 접어 둔다. */
export function cardHtml(card) {
  if (!card || !Array.isArray(card.sections)) return "";
  return card.sections
    .map((s) => {
      const isDx = /^진단/.test(s.title || "");
      const rows = (s.rows || [])
        .map(([k, v]) => `<div class="fr-row"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`)
        .join("");
      return (
        `<details class="fr-sec${isDx ? " fr-dx" : ""}"${isDx ? "" : " open"}>` +
        `<summary>${esc(s.title)}</summary>` +
        (s.note ? `<p class="fr-note">${esc(s.note)}</p>` : "") +
        `<dl class="fr-list">${rows}</dl></details>`
      );
    })
    .join("");
}

const MARK_LABEL = { O: "O", "△": "△", X: "X", N: "해당없음" };

/** 채점표 — 칸마다 O·△·X(신체진찰은 해당없음도) 단추. 진찰 없는 주제는 신체진찰 칸을 잠근다. */
export function checklistHtml(marks = {}, { noPE = false, badNews = false } = {}) {
  let section = "";
  return checklistItems({ badNews })
    .map((it) => {
      const head = it.section !== section ? `<h4 class="fr-ck-sec">${esc(it.sectionTitle)}${it.section === "pe" && noPE ? " <small>이 주제는 진찰 없음</small>" : ""}</h4>` : "";
      section = it.section;
      const locked = noPE && it.section === "pe";
      const opts = ["O", "△", "X", ...(NA_KEYS.has(it.key) ? ["N"] : [])];
      const btns = opts
        .map(
          (m) =>
            `<button type="button" class="fr-mk mk-${m === "O" ? "o" : m === "△" ? "p" : m === "X" ? "x" : "n"}" data-key="${it.key}" data-mark="${m}" aria-pressed="${marks[it.key] === m}"${locked ? " disabled" : ""}>${MARK_LABEL[m]}</button>`
        )
        .join("");
      return (
        head +
        `<div class="fr-ck${marks[it.key] ? " done" : ""}" data-item="${it.key}">` +
        `<div class="fr-ck-text"><b>${esc(it.label)}</b> <span class="fr-pts">${it.pts}점</span><small>${esc(it.hint)}</small></div>` +
        `<div class="fr-ck-btns" role="group" aria-label="${esc(it.label)}">${btns}</div></div>`
      );
    })
    .join("");
}

/** 몇 칸 눌렀나 — { done, total }. */
export function markProgress(marks = {}) {
  const keys = checklistItems().map((i) => i.key);
  return { done: keys.filter((k) => marks[k]).length, total: keys.length };
}

/** "11:05" — 초를 분:초로. */
export function clock(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** "11분 5초" */
export function durationText(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  return m ? `${m}분${s % 60 ? ` ${s % 60}초` : ""}` : `${s}초`;
}

export { FRIEND_MODEL }; // 정의는 scoring.js(isFriendRecord 와 함께)

/**
 * 채점 결과 — scoring.js 로 점수를 계산하고, 결과 창(evalCardHtml)과 기록(buildRecordDocs)에 넘길 값을 만든다.
 * 누르지 않은 칸은 X 로 본다(scoreRecord 와 같다 — 점수를 부풀리지 않는 쪽).
 * @returns { record, scored, evalText }
 */
export function friendResult({ marks = {}, topic = "", fatal = false, fatalReason = "", memo = "", seconds = 0, observer = "" } = {}) {
  const base = { marks: { ...marks }, fatal: !!fatal, fatalReason: String(fatalReason || "").trim() };
  const scored = scoreRecord(base);
  const memoText = String(memo || "").trim();
  const lines = [];
  if (base.fatal) lines.push(`미흡 사유: ${base.fatalReason || "관찰자가 이 주제의 '미흡' 기준에 해당한다고 표시했습니다."}`);
  lines.push(`친구 연습 — 관찰자가 채점표를 눌러 채점했습니다 (AI 채점 아님).${seconds ? ` 면담 시간 ${durationText(seconds)}.` : ""}`);
  if (observer) lines.push(`채점한 사람: ${observer}`);
  lines.push("", "## 관찰자 메모", memoText || "(메모 없음)");
  const record = {
    topic,
    marks: base.marks,
    fatal: base.fatal,
    fatalReason: base.fatalReason,
    total: scored.total,
    history: scored.history,
    pe: scored.pe,
    ppi: scored.ppi,
    grade: scored.grade,
    // 기록 목록의 한 줄 메모 — 관찰자 메모 첫 줄, 없으면 "친구 연습".
    summary: memoText ? `친구 연습 · ${memoText.split(/\n/)[0].slice(0, 180)}` : "친구 연습 (관찰자 채점)",
  };
  return { record, scored, evalText: lines.join("\n") };
}

/** 학생 기기에 보낼 주소 — 로그인 없이 지시문만 보는 door.html. */
export function doorLink(origin, code) {
  return `${String(origin || "").replace(/\/$/, "")}/door.html?c=${encodeURIComponent(code)}`;
}
