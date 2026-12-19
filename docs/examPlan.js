// 홈 "시험일까지 연습 계획" — 실기 날짜를 넣으면 남은 날과 남은 주제(안 해 본 것 + 최근 점수 80점 미만)로 하루 몇 주제를 하면 되는지,
// 오늘 할 주제를 골라 준다. 날짜는 이 기기 localStorage 한 칸(cpx.examDate.v1.<uid>)에 둔다.
// 화면을 모르는 순수 함수라 노드에서 검증한다(test/examPlan1219.test.mjs).
import { escapeHtml } from "./markdown.js";

const KEY = "cpx.examDate.v1.";
const DAY = 24 * 3600 * 1000;
const WEAK = 80; // 최근 점수가 이보다 낮으면 다시 할 주제
const esc = (s) => escapeHtml(String(s ?? ""));
const escAttr = (s) => esc(s).replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** "YYYY-MM-DD" 만 받는다. */
export const validDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00"));

export function loadExamDate(storage, uid) {
  try {
    const v = storage && uid ? storage.getItem(KEY + uid) : null;
    return validDate(v) ? v : "";
  } catch {
    return "";
  }
}
export function saveExamDate(storage, uid, date) {
  if (!storage || !uid) return;
  try {
    if (validDate(date)) storage.setItem(KEY + uid, date);
    else storage.removeItem(KEY + uid);
  } catch {
    /* 저장 못 해도 계획 칸만 비어 보인다 */
  }
}

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * examDate "YYYY-MM-DD", today Date, topics [{name}] (연습할 주제 목록), stats Map(주제 이름 → {count, last}),
 * rows 최신순 기록(오늘 한 횟수를 셀 때). 돌려주는 값: { daysLeft, untried, weak, perDay, doneToday, today: [{name, why}] } 또는 날짜가 없으면 null.
 * 시험 당일까지 남은 날로 나눈다(시험 당일은 빼고, 하루 이상). 오늘 할 주제는 안 해 본 것 먼저, 그다음 점수 낮은 것. 날마다 같은 날엔 같은 주제가 나온다.
 */
export function examPlan({ examDate, today = new Date(), topics = [], stats = new Map(), rows = [] }) {
  if (!validDate(examDate)) return null;
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const daysLeft = Math.round((new Date(examDate + "T00:00:00") - start) / DAY);
  const untried = topics.filter((t) => !stats.get(t.name)?.count).map((t) => t.name);
  const weak = topics
    .map((t) => [t.name, stats.get(t.name)])
    .filter(([, s]) => s && s.count && typeof s.last === "number" && s.last < WEAK)
    .sort((a, b) => a[1].last - b[1].last)
    .map(([n, s]) => ({ name: n, last: s.last }));
  const left = untried.length + weak.length;
  const perDay = daysLeft > 0 ? Math.max(left ? 1 : 0, Math.ceil(left / daysLeft)) : 0;
  const todayKey = ymd(start);
  const doneToday = rows.filter((r) => {
    const d = r?.createdAt?.toDate ? r.createdAt.toDate() : null;
    return d && ymd(d) === todayKey;
  }).length;
  // 날짜로 돌려 고른다 — 새로고침할 때마다 바뀌지 않게(홈 "미연습 주제" 추천과 같은 방식).
  const seed = start.getDate() + start.getMonth() * 31;
  const rot = (arr) => (arr.length ? [...arr.slice(seed % arr.length), ...arr.slice(0, seed % arr.length)] : []);
  const pick = [...rot(untried).map((name) => ({ name, why: "new" })), ...weak.map((w) => ({ name: w.name, why: "weak", last: w.last }))];
  return { daysLeft, untried: untried.length, weak: weak.length, perDay, doneToday, today: pick.slice(0, Math.max(perDay, 0)) };
}

/** 홈 카드. canIv 면 "면담" 링크도 붙인다. */
export function examPlanHtml(plan, examDate, { canIv = false } = {}) {
  const form =
    `<form class="home-plan-form" data-plan-form><label>실기 시험일 <input type="date" name="examDate" value="${escAttr(examDate || "")}" required></label>` +
    `<button type="submit" class="btn small">${examDate ? "바꾸기" : "저장"}</button>` +
    (examDate ? `<button type="button" class="btn-link" data-act="plan-clear">지우기</button>` : "") +
    `</form>`;
  if (!plan) {
    return `<div class="panel home-card home-wide home-plan"><h3>시험일까지 연습 계획</h3>` +
      `<p class="hint">실기 시험 날짜를 넣으면 남은 날과 남은 주제로 하루에 몇 주제씩 하면 되는지, 오늘 할 주제를 골라 드립니다.</p>${form}</div>`;
  }
  if (plan.daysLeft <= 0) {
    return `<div class="panel home-card home-wide home-plan"><h3>시험일까지 연습 계획</h3>` +
      `<p>${plan.daysLeft === 0 ? "오늘이 시험일입니다. 잘 보고 오세요!" : "넣어 둔 시험일이 지났습니다."}</p>${form}</div>`;
  }
  const items = plan.today
    .map(
      (t) =>
        `<li><b>${esc(t.name)}</b> <span class="hint">${t.why === "new" ? "처음" : `다시 · 최근 ${t.last}점`}</span> ` +
        `<button type="button" class="btn-link" data-act="study" data-topic="${escAttr(t.name)}">공부</button>` +
        (canIv ? ` · <button type="button" class="btn-link" data-act="start" data-topic="${escAttr(t.name)}">면담</button>` : "") +
        `</li>`
    )
    .join("");
  const summary = plan.untried + plan.weak
    ? `안 해 본 주제 ${plan.untried}개, 80점 미만 주제 ${plan.weak}개가 남았습니다. 하루 <b>${plan.perDay}개</b>씩 하면 시험 전에 모두 한 번씩 볼 수 있습니다.`
    : "모든 주제를 한 번 이상 했고 최근 점수도 모두 80점 이상입니다. 자주 깎이는 항목 위주로 복습하세요.";
  return (
    `<div class="panel home-card home-wide home-plan">` +
    `<div class="panel-header"><h3>시험일까지 연습 계획</h3><span class="home-dday">D-${plan.daysLeft}</span></div>` +
    `<p class="hint">${summary}${plan.doneToday ? ` 오늘 ${plan.doneToday}번 면담했습니다.` : ""}</p>` +
    (items ? `<ul class="home-todo">${items}</ul>` : "") +
    `<details class="home-plan-edit"><summary>시험일 ${esc(examDate)}</summary>${form}</details>` +
    `</div>`
  );
}
