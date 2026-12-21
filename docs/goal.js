// "다음 면담 목표 하나" — 결과 창에서 깎인 항목 하나를 골라 두면, 다음 면담 시작 때 알려 주고 그 면담 결과 맨 위에 달성 여부를 보여 준다.
// 한 번에 하나만 고치게 하려는 것(같은 증상을 다시 볼 때 점수가 오른다는 연구와 같은 방향). 점수·채점은 바꾸지 않는다.
// 저장은 이 기기 localStorage 한 칸(cpx.goal.v1.<uid>)이다 — 다음 면담 한 번에만 쓰는 값이라 Firestore 에 두지 않는다.
// 화면을 모르는 순수 함수라 노드에서 그대로 검증한다(test/goal.test.mjs).
import { escapeHtml as esc } from "./markdown.js";
import { BAD_NEWS_LABELS } from "./scoring.js";

// esc 는 따옴표를 남긴다 — 속성값 자리에는 이쪽(analytics.js 와 같은 이유).
const escAttr = (v) => esc(v).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const KEY = "cpx.goal.v1.";
const MAX_AGE = 14 * 24 * 3600 * 1000; // 두 주 넘게 묵은 목표는 잊는다
const MAX_CHOICES = 6;

const labelOf = (row, badNews) => (badNews && BAD_NEWS_LABELS[row.key]) || row.label;

/** 이번 결과에서 고를 수 있는 목표 — 깎인(X·△) 항목, 많이 깎인 것부터. */
export function goalChoices(scored, { badNews = false } = {}) {
  return (scored?.rows || [])
    .filter((r) => !r.subtotal && r.key && (r.mark === "X" || r.mark === "△"))
    .map((r) => ({ key: r.key, label: labelOf(r, badNews), mark: r.mark, lost: (r.pts || 0) - (r.got || 0) }))
    .sort((a, b) => b.lost - a.lost)
    .slice(0, MAX_CHOICES);
}

/** 저장된 목표. 없거나 깨졌거나 오래됐으면 null. */
export function loadGoal(storage, uid, now = Date.now()) {
  if (!storage || !uid) return null;
  try {
    const g = JSON.parse(storage.getItem(KEY + uid) || "null");
    if (!g || typeof g.key !== "string" || typeof g.label !== "string") return null;
    if (!(now - Number(g.setAt) < MAX_AGE)) return null;
    return g;
  } catch {
    return null;
  }
}

/** goal 이 null 이면 지운다. */
export function saveGoal(storage, uid, goal) {
  if (!storage || !uid) return;
  try {
    if (goal) storage.setItem(KEY + uid, JSON.stringify(goal));
    else storage.removeItem(KEY + uid);
  } catch {
    /* 사생활 보호 모드 등 — 목표 없이 진행 */
  }
}

/**
 * 면담이 끝난 뒤 목표 항목이 어떻게 됐나. 그 항목이 이번 채점표에 없거나 해당없음이면 null(달성 여부를 말할 수 없다).
 * 나쁜 소식 전하기는 공통 칸 넷을 SPIKES 항목으로 채점한다 — "과거력" 목표를 그 면담의 같은 칸(시나리오별 핵심 내용)으로
 * 재면 묻지도 않은 과거력이 "달성"으로 나왔다(2026-12-22). 뜻이 다른 칸이면 null. badNews 는 이번 면담이 나쁜 소식인지.
 */
export function goalOutcome(goal, scored, { badNews = false } = {}) {
  if (!goal || !scored) return null;
  const spikes = BAD_NEWS_LABELS[goal.key];
  if (spikes && (goal.label === spikes) !== !!badNews) return null;
  const row = (scored.rows || []).find((r) => !r.subtotal && r.key === goal.key);
  if (!row || row.mark === "N") return null;
  return { label: goal.label, from: goal.mark || "", to: row.mark, met: row.mark === "O", better: row.mark === "△" && goal.mark === "X" };
}

/** 결과 창 맨 위 한 줄. */
export function goalResultHtml(o) {
  if (!o) return "";
  const cls = o.met ? "met" : o.better ? "better" : "miss";
  const word = o.met ? "달성" : o.better ? "조금 나아짐" : "아직";
  const move = o.from ? `${esc(o.from)} → ${esc(o.to)}` : esc(o.to);
  return `<div class="iv-goal-result ${cls}"><b>이번 목표</b> ${esc(o.label)} · ${move} <span class="iv-goal-word">${word}</span></div>`;
}

/** 이번 면담에서 잴 수 없던 목표(진찰 없는 주제의 진찰 항목 등) — 말없이 지우지 않고 다음 면담으로 넘긴다고 알린다. */
export function goalCarryHtml(goal) {
  return goal ? `<div class="iv-goal-result"><b>이번 목표</b> ${esc(goal.label)} · 이번 주제에서는 채점하지 않는 항목이라 다음 면담으로 넘깁니다</div>` : "";
}

/** 결과 창 "다음 면담 목표" 고르는 칩. current 는 지금 저장된 목표(같은 칩이 눌린 채로 보인다). */
export function goalPickerHtml(choices, current = null) {
  if (!choices || !choices.length) return "";
  const chips = choices
    .map((c) => {
      const on = !!current && current.key === c.key;
      return `<button type="button" class="iv-goal-chip" data-goal="${escAttr(c.key)}" data-goal-label="${escAttr(c.label)}" data-goal-mark="${escAttr(c.mark)}" aria-pressed="${on}">${esc(c.label)} <span class="mk-mini">${esc(c.mark)}</span></button>`;
    })
    .join("");
  return (
    `<div class="iv-goal-pick"><div class="iv-goal-head"><b>다음 면담 목표 하나</b> <span class="hint">고르면 다음 면담에서 알려 주고, 끝나면 달성했는지 보여 줍니다</span></div>` +
    `<div class="iv-goal-chips">${chips}</div></div>`
  );
}

/** 면담 시작 줄에 붙일 말. */
export function goalBannerText(goal) {
  return goal ? `이번 목표: ${goal.label}` : "";
}
