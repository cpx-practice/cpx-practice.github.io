// 채점 결과 창의 HTML 을 만드는 순수 함수들. 상태·DOM 을 모르므로 노드에서 그대로 검증한다(test/evalView.test.mjs).
// 버튼 동작(data-again·data-study·data-mock-*)은 interview.js 가 결과 창에 이벤트를 걸어 처리한다.
import { escapeHtml as esc, renderMarkdown } from "./markdown.js";
import { findReason, parseEvalItems, stripEvalItems } from "./export.js";
import { fatalReason, missedRequired, compareWithPrevious, weakItems, scoreRecord, BAD_NEWS, BAD_NEWS_LABELS } from "./scoring.js";
import { matchTopic } from "./topics.js";
import { phaseParts, fmtDuration, stripTimingLine, parseTimingLine } from "./timing.js";
import { itemEvidence } from "./evidence.js";
import { splitCoaching, coachingHtml, missedCueTurn } from "./coaching.js";
import { transcriptReply } from "./evalRecord.js";
import { askExamples, askHtml } from "./askExamples.js";

export const MARK_CLASS = { O: "mk-o", "△": "mk-p", X: "mk-x", N: "mk-n" };

// 코드가 계산한 항목별 점수표 (scoring.js). AI 가 적은 숫자는 쓰지 않는다.
// 점수 표 하나에 항목·평가·점수와 채점문의 근거를 합친다. 근거는 항목 이름 아래 작은 글씨로 붙는다.
// evidence(evidence.js itemEvidence)가 있으면 그 항목에서 학생이 실제로 한 말을 근거 아래에 붙인다.
// 만점(O)·해당없음 줄은 "full" 로 표시해 두고, 위의 "놓친 항목만" 버튼이 표에 only-missed 를 붙이면 그 줄만 숨긴다.
// 나쁜 소식 전하기인지 — 결과 창·기록 상세에서 칸 이름·복습 링크·문구를 SPIKES 쪽으로 바꾼다.
const isBadNewsTopic = (topic) => String(topic || "").trim() === BAD_NEWS || matchTopic(topic)?.name === BAD_NEWS;

// asks(askExamples.js)가 있으면 X·△ 줄 맨 아래에 그 칸의 예시 질문을 접어서 붙인다.
// jump 이 참이면 "내가 한 말" 인용이 단추가 되어 누르면 대화의 그 줄로 간다(evidence 의 at, talkHtml 의 data-line).
export function scoreTableHtml(scored, items = [], evidence = null, { badNews = false, jump = false, asks = null } = {}) {
  if (!scored) return "";
  let section = "";
  const body = scored.rows
    .map((r) => {
      if (r.subtotal) return `<tr class="sub"><td>${esc(r.section)} 소계</td><td></td><td>${r.got} / ${r.pts}</td></tr>`;
      const head = r.section !== section ? `<tr class="sec"><th colspan="3">${esc(r.section)}</th></tr>` : "";
      section = r.section;
      const why = findReason(items, r.label, r.key);
      // 나쁜 소식 전하기는 공통 칸 넷을 SPIKES 항목으로 채점한다 — "주호소&현병력" 대신 그 이름으로(친구 연습 채점표와 같게).
      const label = (badNews && BAD_NEWS_LABELS[r.key]) || r.label;
      const ok = r.mark === "O" || r.mark === "N";
      return (
        head +
        `<tr class="item${ok ? " full" : ""}"><td><div class="iv-item-name">${esc(label)}</div>${whyHtml(why)}${saidHtml(evidence && r.key ? evidence[r.key] : null, r.mark, jump)}${ok || !asks ? "" : askHtml(asks[r.key], r.key)}</td>` +
        `<td class="mk ${MARK_CLASS[r.mark] || ""}">${esc(r.mark === "N" ? "해당없음" : r.mark)}</td><td>${r.got} / ${r.pts}</td></tr>`
      );
    })
    .join("");
  const missed = scored.rows.filter((r) => !r.subtotal && r.mark !== "O" && r.mark !== "N").length;
  const filter =
    `<div class="iv-score-filter"><span class="seg" role="group" aria-label="점수표 보기">` +
    `<button type="button" class="seg-btn" data-score-filter="all" aria-pressed="true">전체</button>` +
    `<button type="button" class="seg-btn" data-score-filter="missed" aria-pressed="false"${missed ? "" : " disabled"}>놓친 항목만 (${missed})</button>` +
    `</span></div>`;
  return `${filter}<table class="iv-score"><tbody>${body}</tbody></table>`;
}

// 근거 문장 안에 섞여 있던 보정 메모 — "(대화 확인 조정: 이유)", "(인용한 말이 대화에 없어 뺌)" — 를 떼어
// 근거 아래 작은 "자동 확인" 줄로 따로 보여 준다. 채점문 원문(기록·내보내기)은 그대로 두고 화면에서만 나눈다.
const REASON = "((?:[^;()（）]|\\([^()]*\\))+)";
export function splitAuditNotes(why) {
  const notes = [];
  let text = String(why || "")
    .replace(new RegExp(`\\s*[;·]?\\s*대화 확인 조정:\\s*${REASON}`, "g"), (_, r) => {
      notes.push(r.trim());
      return "";
    })
    .replace(/\s*[;·]?\s*인용한 말이 대화에 없어 뺌/g, () => {
      notes.push("AI가 근거로 든 말이 실제 대화에 없어 지웠습니다");
      return "";
    });
  text = text.replace(/[(（]\s*[)）]/g, "").replace(/([(（])\s*[;·]\s*/g, "$1").replace(/\s+([.,])/g, "$1").trim();
  return { text, notes };
}
function whyHtml(why) {
  if (!why) return "";
  const { text, notes } = splitAuditNotes(why);
  return (
    (text ? `<div class="iv-item-why">${esc(text)}</div>` : "") +
    notes.map((n) => `<div class="iv-item-adjust"><span class="iv-adjust-tag">자동 확인</span> ${esc(n)}</div>`).join("")
  );
}

// 항목 아래 "내가 한 말" — 따옴표로 묶은 학생 발화, 또는 질문 수 같은 한 줄 메모.
// 발화는 낱말로 찾은 "관련된 말"이라 채점에서 인정됐다는 뜻이 아니다. X·△ 줄에서 "내가 한 말"만 붙어 있으면
// "말했는데 왜 X?"로 읽혀(2026-12-08 UX 평가) 그 줄에는 "관련해 한 말"과 기준에 못 미쳤다는 한 줄을 붙인다.
// jump 이면 대화 자리(ev.at)가 있는 인용을 단추로 — 누르면 대화에서 그 줄을 보여 준다(결과 창·기록 상세가 처리).
export function saidHtml(ev, mark = "O", jump = false) {
  if (!ev || (!ev.quotes?.length && !ev.note)) return "";
  const quotes = (ev.quotes || [])
    .map((q, i) => {
      const at = ev.at?.[i];
      return jump && Number.isInteger(at)
        ? `<button type="button" class="iv-said-q" data-turn="${at}" title="대화에서 이 말 보기"><q>${esc(q)}</q></button>`
        : `<q>${esc(q)}</q>`;
    })
    .join(" ");
  const short = mark === "X" || mark === "△";
  const label = short ? "관련해 한 말" : "내가 한 말";
  const tail = short && ev.quotes?.length ? `<span class="iv-said-short">${mark === "X" ? "채점 기준에는 못 미쳤습니다" : "일부만 인정됐습니다"}</span>` : "";
  return `<div class="iv-item-said"><span class="iv-said-label">${label}</span> ${quotes}${ev.note ? `${quotes ? " · " : ""}${esc(ev.note)}` : ""}${tail}</div>`;
}

// 대화 한 줄씩 — 인용 단추(data-turn)가 가리키는 자리(data-line)를 단다. talk 은 itemEvidence 에 넘긴 것과 같은 배열이어야 한다.
// 기록에서 되살린 대화(parseTranscript)는 line 에 전사 그대로가 있고, 면담 중 대화는 저장 전사와 같은 꼴로 만든다(buildTranscript).
// span 으로 그린다 — 기록 상세의 문진 전사 칸이 <pre> 라서(줄바꿈 그대로) 블록 요소를 넣을 수 없다.
// flagTurn: 코칭 "놓친 단서"가 가리키는 환자 말 — 그 줄에 🚩 를 붙인다.
export function talkHtml(talk, { flagTurn = null } = {}) {
  if (!Array.isArray(talk) || !talk.length) return "";
  return talk
    .map((h, i) => {
      if (h.role === "user" && /^\s*평가\s*$/.test(String(h.text || ""))) return "";
      const line = h.line || (h.role === "user" ? `의사: ${h.text}` : transcriptReply(h.text));
      if (!line) return "";
      const flag = i === flagTurn;
      return `<span class="iv-talk-line ${h.role === "user" ? "me" : "them"}${flag ? " flag" : ""}" data-line="${i}">${flag ? '<span class="iv-flag" title="놓친 단서">🚩 놓친 단서</span>' : ""}${esc(line)}</span>`;
    })
    .join("");
}

// 영역별 걸린 시간 (timing.js phaseTimes). 막대 길이는 합계에 대한 비율.
export function timingHtml(t) {
  if (!t || !t.total) return "";
  const parts = phaseParts(t);
  const bar = parts
    .map(([n, s], i) => `<span class="part s${i}" style="flex:${Math.max(s, 1)}" title="${esc(n)} ${esc(fmtDuration(s))}"></span>`)
    .join("");
  const legend = parts.map(([n, s], i) => `<span class="lg"><i class="dot s${i}"></i>${esc(n)} <b>${esc(fmtDuration(s))}</b></span>`).join("");
  return (
    `<div class="iv-time"><div class="iv-time-head"><b>영역별 걸린 시간</b><span class="hint">합계 ${esc(fmtDuration(t.total))} · 환자 답을 기다린 시간 제외</span></div>` +
    `<div class="iv-time-bar">${bar}</div><div class="iv-time-legend">${legend}</div></div>`
  );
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
  const bad = isBadNewsTopic(topic);
  // 나쁜 소식 전하기 가이드에는 현병력·위험 신호 칸이 없다 — 깎인 SPIKES 칸은 그 주제의 채점 기준으로 보낸다.
  const linkOf = (r) => (bad ? (BAD_NEWS_LABELS[r.key] ? [BAD_NEWS_LABELS[r.key], "rubric", "채점 기준"] : null) : REVIEW_LINKS[r.label] ? [r.label, ...REVIEW_LINKS[r.label]] : null);
  const missed = (scored?.rows || []).filter((r) => !r.subtotal && (r.mark === "X" || r.mark === "△") && linkOf(r));
  const anyMissed = (scored?.rows || []).some((r) => !r.subtotal && (r.mark === "X" || r.mark === "△"));
  const list = missed
    .map((r) => {
      const [label, sec, name] = linkOf(r);
      return `<li><span class="mk ${MARK_CLASS[r.mark]}">${esc(r.mark)}</span> ${esc(label)} → <button type="button" class="linklike" data-study="${sec}">${esc(name)} 보기</button></li>`;
    })
    .join("");
  return (
    `<div class="iv-review"><div class="iv-review-head">복습하기</div>` +
    (list
      ? `<p class="hint">점수가 깎인 항목을 공부 탭의 「${esc(topic)}」 가이드에서 다시 볼 수 있습니다.</p><ul>${list}</ul>`
      : bad
        ? `<p class="hint">SPIKES 항목은 잘 챙겼습니다. 「${esc(topic)}」 가이드로 다른 시나리오도 훑어보세요.</p>`
        : `<p class="hint">병력청취 항목은 잘 챙겼습니다. 「${esc(topic)}」 가이드로 다른 진단도 훑어보세요.</p>`) +
    `<div class="iv-review-btns"><button type="button" class="btn small" data-study="">이 주제 공부하기</button>` +
    // 놓친 항목(X·△)이 하나라도 있으면 복습 카드로 — 이번 면담에서 놓친 것도 카드에 바로 들어간다(flashcards.js).
    (anyMissed ? `<button type="button" class="btn small" data-study="flash">놓친 항목 카드로 복습</button>` : "") +
    `</div></div>`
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

// "II 항목은 모두 N으로 처리함", "신체진찰은 해당없음(N)으로 처리" 같은 채점 처리 메모 줄.
const META_NOTE = /^\s*(?:[-*•]\s*)?[^\n]{0,40}(?:II|신체\s*진찰)[^\n]{0,20}(?:항목|칸)?[^\n]{0,20}(?:N|해당\s*없음)\)?\s*(?:으로|로)\s*처리(?:함|했|합니다|하였)?[^\n]{0,30}$/;
export function dropMetaNotes(md) {
  return String(md || "")
    .split("\n")
    .filter((l) => !META_NOTE.test(l))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const FATAL_PREFIX = "미흡 사유:";
const MISSED_PREFIX = "빠지거나 어긋난 필수 검사:";
const startsWith = (l, p) => l.trim().replace(/^\*\*|\*\*$/g, "").startsWith(p);
/** 채점문에서 prefix 로 시작하는 줄의 나머지. 없으면 "". */
function leadLine(md, prefix) {
  const line = String(md || "").split("\n").find((l) => startsWith(l, prefix));
  return line ? line.trim().replace(/^\*\*|\*\*$/g, "").slice(prefix.length).trim() : "";
}
function dropLeadLines(md, prefixes) {
  return String(md || "")
    .split("\n")
    .filter((l) => !prefixes.some((p) => startsWith(l, p)))
    .join("\n")
    .replace(/^\n+/, "");
}

/**
 * 결과 창 본문. nextHtml 은 againHtml 이나 mockNextHtml 의 결과, records 는 비교할 지난 기록(비교 기능이 꺼졌으면 null).
 * timing 은 영역별 걸린 시간(timing.js phaseTimes), evidence 는 항목별 학생 발화(evidence.js itemEvidence). 없으면 그 칸을 그리지 않는다.
 * 항목별 근거는 점수 표에 합치고, 채점문에는 잘한 점·개선점·조정 항목만 남긴다.
 * 항목 줄을 못 읽었거나 점수 표가 없으면(예전 형식) 채점문을 그대로 보여 준다.
 */
// talk 이 있으면 인용 단추가 대화로 이어진다. talkInCard 면 카드 맨 아래에 접힌 "대화 다시 보기"를 그리고(결과 창), 아니면
// 부르는 쪽이 따로 그린 전사(기록 상세의 문진 전사 탭)로 간다. study 는 이 주제의 공부 자료, patient 는 지시문의 나이·성별(놓친 항목 예시 질문용). goalHtml 은 "이번 목표" 결과 줄(goal.js), pickHtml 은 다음 목표 고르는 칸.
export function evalCardHtml({ record, mdText, topic, scored, nextHtml, records, canStudy, timing = null, evidence = null, talk = null, talkInCard = false, goalHtml = "", pickHtml = "", study = null, patient = null }) {
  const total = typeof record.total === "number" ? `${record.total} / 100` : "";
  const items = scored ? parseEvalItems(mdText) : [];
  // 채점문 앞의 "걸린 시간:" 줄은 기록 탭용이다 — 결과 창에서는 막대(timingHtml)로 따로 그린다.
  const body = timing ? stripTimingLine(mdText) : mdText;
  // "미흡 사유:"·"빠지거나 어긋난 필수 검사:" 줄은 채점문 맨 앞에도 붙어 있어(기록 탭용) 위의 상자와 두 번 나왔다 — 상자로만 보인다.
  // 기록 탭에서 다시 열 때는 record 에 이 값이 없으니 채점문 줄에서 꺼내 상자를 그린다.
  const fatalText = record.fatal ? fatalReason(record) : leadLine(body, FATAL_PREFIX);
  const missedText = missedRequired(record) || leadLine(body, MISSED_PREFIX);
  const trimmed = dropLeadLines(body, [FATAL_PREFIX, MISSED_PREFIX]);
  // "임상추론 코칭"(감별진단·검사·처치·설명)은 채점문에서 떼어 점수 표 아래 상자로 그린다(coaching.js).
  const coach = splitCoaching(trimmed);
  const bad = isBadNewsTopic(topic || record.topic);
  // 모델이 채점문에 남기는 처리 메모("진찰 없이 평가가 들어왔으므로 II 항목은 모두 N으로 처리함")는 학생에게 뜻이 없다 — 걷는다.
  const narrative = dropMetaNotes(items.length >= 2 ? stripEvalItems(coach.rest) : coach.rest);
  const lines = talk ? talkHtml(talk, { flagTurn: missedCueTurn(coach.rows, talk) }) : "";
  // 놓친 항목 아래 "이렇게 물어보세요" — 공부 자료(study)를 못 불러왔으면 없이 그린다.
  const asks = scored && study ? askExamples({ study, topic: topic || record.topic, marks: marksOf(scored), history: talk, patient, evalText: mdText }) : null;
  return `
      <div class="iv-eval-card">
        <div class="iv-eval-head">
          <span class="grade">${esc(record.grade || "채점 완료")}</span>
          <span class="score">${esc(total)}</span>
        </div>
        ${fatalText ? `<div class="iv-eval-fatal">${FATAL_PREFIX} ${esc(fatalText)}</div>` : ""}
        ${missedText ? `<div class="iv-eval-missed">${bad ? "빠지거나 어긋난 필수 내용:" : MISSED_PREFIX} ${esc(missedText)}</div>` : ""}
        ${topic ? `<div class="iv-eval-topic">케이스: ${esc(topic)}</div>` : ""}
        ${goalHtml}
        ${pickHtml}
        ${nextHtml}
        ${compareHtml(record, topic, records)}
        ${timingHtml(timing)}
        ${lines && evidence ? `<p class="hint iv-said-tip">따옴표 안의 말을 누르면 대화에서 그 줄을 보여 줍니다.</p>` : ""}
        ${scoreTableHtml(scored, items, evidence, { badNews: bad, jump: !!lines, asks })}
        ${coachingHtml(coach.rows, { talk: lines ? talk : null })}
        ${reviewHtml(scored, topic, canStudy)}
        <div class="iv-eval-body md">${renderMarkdown(narrative)}</div>
        ${lines && talkInCard ? `<details class="iv-talk"><summary>대화 다시 보기</summary><div class="iv-talk-body">${lines}</div></details>` : ""}
      </div>`;
}

const marksOf = (scored) => Object.fromEntries(scored.rows.filter((r) => r.key).map((r) => [r.key, r.mark]));

/**
 * 기록 탭에서 다시 연 기록 — 결과 창과 같은 카드(점수표·놓친 항목만·걸린 시간·내가 한 말)로 그린다.
 * r 은 records 문서(marks·totalScore·grade·topic), evalText·talk 은 recordDetails 의 채점 원문과 전사를 되살린 대화.
 * marks 가 없는 옛 기록이면 null — 부르는 쪽이 예전처럼 채점 원문을 보여 준다.
 */
export function recordCardHtml({ r, evalText, talk = null, redFlagQs = [], study = null }) {
  if (!r || !r.marks) return null;
  const scored = scoreRecord({ topic: r.topic, marks: r.marks });
  if (!scored) return null;
  const record = { total: typeof r.totalScore === "number" ? r.totalScore : scored.total, grade: r.grade || scored.grade };
  const evidence = talk && talk.length ? itemEvidence(talk, { redFlagQs, badNews: String(r.topic || "").trim() === "나쁜 소식 전하기" }) : null;
  return evalCardHtml({
    record,
    mdText: String(evalText || ""),
    topic: r.topic || "",
    scored,
    nextHtml: "",
    records: null,
    canStudy: false,
    timing: parseTimingLine(evalText),
    evidence,
    talk: talk && talk.length ? talk : null, // 인용 단추는 문진 전사 탭(app.js 가 talkHtml 로 그림)으로 간다
    study,
  });
}
