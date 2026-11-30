// 채점 결과 창의 HTML 을 만드는 순수 함수들. 상태·DOM 을 모르므로 노드에서 그대로 검증한다(test/evalView.test.mjs).
// 버튼 동작(data-again·data-study·data-mock-*)은 interview.js 가 결과 창에 이벤트를 걸어 처리한다.
import { escapeHtml as esc, renderMarkdown } from "./markdown.js";
import { findReason, parseEvalItems, stripEvalItems } from "./export.js";
import { fatalReason, missedRequired, compareWithPrevious, weakItems } from "./scoring.js";
import { matchTopic } from "./topics.js";

export const MARK_CLASS = { O: "mk-o", "△": "mk-p", X: "mk-x", N: "mk-n" };

// 코드가 계산한 항목별 점수표 (scoring.js). AI 가 적은 숫자는 쓰지 않는다.
// 점수 표 하나에 항목·평가·점수와 채점문의 근거를 합친다. 근거는 항목 이름 아래 작은 글씨로 붙는다.
export function scoreTableHtml(scored, items = []) {
  if (!scored) return "";
  let section = "";
  const body = scored.rows
    .map((r) => {
      if (r.subtotal) return `<tr class="sub"><td>${esc(r.section)} 소계</td><td></td><td>${r.got} / ${r.pts}</td></tr>`;
      const head = r.section !== section ? `<tr class="sec"><th colspan="3">${esc(r.section)}</th></tr>` : "";
      section = r.section;
      const why = findReason(items, r.label);
      return (
        head +
        `<tr class="item"><td><div class="iv-item-name">${esc(r.label)}</div>${why ? `<div class="iv-item-why">${esc(why)}</div>` : ""}</td>` +
        `<td class="mk ${MARK_CLASS[r.mark] || ""}">${esc(r.mark === "N" ? "해당없음" : r.mark)}</td><td>${r.got} / ${r.pts}</td></tr>`
      );
    })
    .join("");
  return `<table class="iv-score"><tbody>${body}</tbody></table>`;
}

// 복습 — 점수가 깎인 병력청취 항목을 공부 탭의 같은 주제 가이드로 잇는다.
// 채점표는 모든 주제가 같은 큰 항목이라 "몇 번째 단계를 놓쳤다"까지는 못 짚고, 그 항목을 익히는 가이드 부분으로 보낸다.
export const REVIEW_LINKS = {
  "주호소&현병력": ["hpi", "현병력 질문"],
  "Red Flag/감별진단": ["redflag", "위험 신호·배제 질문"],
  "과거력·약물력·가족력·사회력": ["pmh", "과거력·약 질문"],
  "Safety Netting": ["pitfalls", "놓치기 쉬운 것"],
};
export function reviewHtml(scored, topic, canStudy) {
  if (!canStudy || !topic || topic === "무작위") return "";
  const missed = (scored?.rows || []).filter((r) => !r.subtotal && (r.mark === "X" || r.mark === "△") && REVIEW_LINKS[r.label]);
  const list = missed
    .map((r) => {
      const [sec, name] = REVIEW_LINKS[r.label];
      return `<li><span class="mk ${MARK_CLASS[r.mark]}">${esc(r.mark)}</span> ${esc(r.label)} → <button type="button" class="linklike" data-study="${sec}">${esc(name)} 보기</button></li>`;
    })
    .join("");
  return (
    `<div class="iv-review"><div class="iv-review-head">복습하기</div>` +
    (list
      ? `<p class="hint">점수가 깎인 항목을 공부 탭의 「${esc(topic)}」 가이드에서 다시 볼 수 있습니다.</p><ul>${list}</ul>`
      : `<p class="hint">병력청취 항목은 잘 챙겼습니다. 「${esc(topic)}」 가이드로 다른 진단도 훑어보세요.</p>`) +
    `<button type="button" class="btn small" data-study="">이 주제 공부하기</button></div>`
  );
}

// 같은 주제를 전에 면담한 적이 있으면 그때와 견준다 — 무엇이 나아졌는지 바로 보이게.
export function compareHtml(record, topic, records) {
  const t = topic && matchTopic(topic);
  if (!t || !records) return "";
  const cmp = compareWithPrevious(records, (r) => matchTopic(r.topic)?.name === t.name, record);
  if (!cmp) return "";
  const sign = cmp.delta > 0 ? `+${cmp.delta}` : `${cmp.delta}`;
  const list = (arr) => arr.map((c) => `${esc(c.label)} ${esc(c.from)}→${esc(c.to)}`).join(", ");
  return (
    `<div class="iv-compare ${cmp.delta >= 0 ? "up" : "down"}">` +
    `<b>지난번과 비교</b> ${cmp.prevScore}점 → ${esc(String(record.total))}점 (${sign})` +
    (cmp.better.length ? `<div>나아진 항목: ${list(cmp.better)}</div>` : "") +
    (cmp.worse.length ? `<div>떨어진 항목: ${list(cmp.worse)}</div>` : "") +
    `</div>`
  );
}

/** 모의고사 도중(다음 문제 버튼) 또는 끝(결과 요약). mock.results 에 이번 문제가 이미 들어 있어야 한다. */
export function mockNextHtml(mock) {
  const n = mock.results.length;
  if (n < mock.total) {
    return `<div class="iv-next"><span class="hint">모의고사 ${n}/${mock.total} 끝</span>` +
      `<button type="button" class="btn small primary" data-mock-next>다음 문제 (${n + 1}/${mock.total})</button>` +
      `<button type="button" class="btn small" data-mock-stop>그만하기</button></div>`;
  }
  const scored = mock.results.filter((r) => typeof r.total === "number");
  const avg = scored.length ? Math.round(scored.reduce((s, r) => s + r.total, 0) / scored.length) : null;
  const weak = weakItems(mock.results, { n: mock.total, min: 2 }).slice(0, 3);
  return (
    `<div class="iv-mock-summary"><b>모의고사 결과</b>${mock.set ? ` (${mock.set.toUpperCase()} · ${mock.mode === "answer" ? "정답 질환" : "감별부터"})` : ""} ${mock.total}문제${avg !== null ? ` · 평균 ${avg}점` : ""}` +
    `<ol>${mock.results.map((r) => `<li>${esc(r.topic)} ${r.total ?? "-"}점</li>`).join("")}</ol>` +
    (weak.length ? `<div>자주 깎인 항목: ${weak.map((w) => `${esc(w.label)} ${Math.round(w.ratio * 100)}%`).join(", ")}</div>` : "") +
    `</div><div class="iv-next"><button type="button" class="btn small primary" data-mock-stop>모의고사 끝내기</button></div>`
  );
}

/** "같은 주제로 다시"·"무작위로 새 면담" 버튼. canAgain = 그 주제가 시작 화면 목록에 있는지. */
export function againHtml(topic, canAgain) {
  return `<div class="iv-next">
          ${topic && topic !== "무작위" && canAgain ? `<button type="button" class="btn small primary" data-again="${esc(topic)}">같은 주제로 다시</button>` : ""}
          <button type="button" class="btn small" data-again="">무작위로 새 면담</button>
        </div>`;
}

/**
 * 결과 창 본문. nextHtml 은 againHtml 이나 mockNextHtml 의 결과, records 는 비교할 지난 기록(비교 기능이 꺼졌으면 null).
 * 항목별 근거는 점수 표에 합치고, 채점문에는 잘한 점·개선점·조정 항목만 남긴다.
 * 항목 줄을 못 읽었거나 점수 표가 없으면(예전 형식) 채점문을 그대로 보여 준다.
 */
export function evalCardHtml({ record, mdText, topic, scored, nextHtml, records, canStudy }) {
  const total = typeof record.total === "number" ? `${record.total} / 100` : "";
  const items = scored ? parseEvalItems(mdText) : [];
  const narrative = items.length >= 2 ? stripEvalItems(mdText) : mdText;
  return `
      <div class="iv-eval-card">
        <div class="iv-eval-head">
          <span class="grade">${esc(record.grade || "채점 완료")}</span>
          <span class="score">${esc(total)}</span>
        </div>
        ${record.fatal ? `<div class="iv-eval-fatal">미흡 사유: ${esc(fatalReason(record))}</div>` : ""}
        ${missedRequired(record) ? `<div class="iv-eval-missed">빠지거나 어긋난 필수 검사: ${esc(missedRequired(record))}</div>` : ""}
        ${topic ? `<div class="iv-eval-topic">케이스: ${esc(topic)}</div>` : ""}
        ${nextHtml}
        ${compareHtml(record, topic, records)}
        ${scoreTableHtml(scored, items)}
        ${reviewHtml(scored, topic, canStudy)}
        <div class="iv-eval-body md">${renderMarkdown(narrative)}</div>
      </div>`;
}
