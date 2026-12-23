// 공부 탭 — 주제별 감별 진단, 진단마다 핵심 단서, 채점표를 보여 준다.
// 자료는 scripts/build-study.mjs 가 cpx-worker 의 카드와 채점표에서 미리 만든 docs/study/*.json 이다(면담 서버를 쓰지 않는다).
import { EXAM_SETS } from "./examSets.js";
import { escapeHtml, renderMarkdown } from "./markdown.js";
import { matchTopic, normalizeTopic, TOPICS, TOPIC_GROUPS } from "./topics.js";
import { buildDeck, dueCards, review, frontHtml, backHtml, nextText, cardLabel, INTERVALS } from "./flashcards.js";
import { mergeFlashStates, pruneFlashState, sameFlashState } from "./flashSync.js";
import { parseEvalItems, findReason, downloadText } from "./export.js";
import { splitCoaching } from "./coaching.js";
import { SECTIONS, isFriendRecord } from "./scoring.js";
import { topicBlocks, setBlocks, blocksToDocx, blocksToHtml, docName } from "./studyDoc.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => escapeHtml(String(s ?? ""));

// 채점표는 scripts/build-study.mjs 가 학생용으로 손질해 둔 것이다(채점자용 설명·시나리오 ID 제거).
const studentChecklist = (md) => String(md || "");

function scenarioCard(s, i) {
  const flags = s.flags && s.flags.length
    ? `<ul class="study-flags">${s.flags.map((f) => `<li><span class="q">${esc(f.q)}</span> → ${esc(f.a)}</li>`).join("")}</ul>`
    : "";
  // 현병력·증상·소견은 위의 비교표에 있으므로 카드에는 문답만 둔다.
  const body = flags || `<p class="hint">이 진단은 따로 정리된 문답이 없습니다. 위 비교표를 보세요.</p>`;
  return `<details class="study-card"${i === 0 ? "" : ""}><summary><b>${esc(s.dx)}</b></summary>${body}</details>`;
}

// 진단을 열로, 단서를 행으로 놓은 비교표 — 카드에서 자동으로 만들어 모든 주제에 쓴다.
function matrixHtml(scenarios) {
  const hpi = (s, label) => (s.hpi.find((h) => h.label === label) || {}).text || "";
  const join = (arr) => (arr || []).join(" · ");
  const R = [
    ["환자", (s) => s.who],
    ["첫마디", (s) => (s.opening ? `“${s.opening}”` : "")],
    ["발병", (s) => hpi(s, "발병")],
    ["양상", (s) => hpi(s, "양상")],
    ["위치", (s) => hpi(s, "위치")],
    ["방사", (s) => hpi(s, "방사")],
    ["악화 요인", (s) => hpi(s, "악화 요인")],
    ["완화 요인", (s) => hpi(s, "완화 요인")],
    ["경과", (s) => hpi(s, "경과")],
    ["시간 양상", (s) => hpi(s, "시간 양상")],
    // 나쁜 소식 전하기(12) 카드의 단서 — 다른 주제에는 없어 빈 행으로 빠진다.
    ...["상황", "면담 대상", "동행", "이미 아는 것", "전할 소식", "꼭 전할 것", "하면 안 되는 말", "예상 반응", "환자가 묻는 질문"].map((l) => [l, (s) => hpi(s, l)]),
    ["있는 증상", (s) => join(s.positive)],
    ["없는 증상", (s) => join(s.negative)],
    ["과거력·약", (s) => s.history.map((h) => `${h.label}: ${h.text}`).join(" / ")],
    ["활력징후", (s) => join(s.vitals)],
    ["이상 진찰 소견", (s) => s.pe.map((p) => `${p.label}: ${p.text}`).join(" / ")],
    ["진찰 때 지킬 점", (s) => (s.peNotes || []).map((p) => `${p.label}: ${p.text}`).join(" / ")],
  ];
  const body = R.map(([label, get]) => {
    const cells = scenarios.map(get);
    if (cells.every((c) => !c)) return ""; // 어느 진단에도 없는 행은 뺀다
    return `<tr><th>${esc(label)}</th>${cells.map((c) => `<td>${esc(c) || '<span class="muted">—</span>'}</td>`).join("")}</tr>`;
  }).join("");
  // 하나씩 보기 — 휴대폰에서 넓은 표를 옆으로 밀지 않고, 진단을 골라 그 진단의 단서를 위아래로 본다.
  const rows = R.filter(([, get]) => scenarios.some((s) => get(s)));
  const one = scenarios
    .map(
      (s, i) =>
        `<dl class="mx-one${i === 0 ? " on" : ""}" data-i="${i}">` +
        rows.map(([label, get]) => `<dt>${esc(label)}</dt><dd>${esc(get(s)) || '<span class="muted">—</span>'}</dd>`).join("") +
        `</dl>`
    )
    .join("");
  return (
    `<div class="mx" data-mode="${matrixMode()}">` +
    `<div class="mx-bar"><span class="seg" role="group" aria-label="보는 방식">` +
    `<button type="button" class="seg-btn" data-mx-mode="one">하나씩</button><button type="button" class="seg-btn" data-mx-mode="all">전체</button></span></div>` +
    `<div class="mx-dx" role="tablist">${scenarios.map((s, i) => `<button type="button" class="mx-dx-btn${i === 0 ? " on" : ""}" data-mx-dx="${i}" role="tab">${esc(s.dx)}</button>`).join("")}</div>` +
    `<div class="mx-ones">${one}</div>` +
    `<div class="table-wrap matrix-wrap"><table class="study-table matrix-table" style="--cols:${scenarios.length}">` +
    `<thead><tr><th></th>${scenarios.map((s) => `<th>${esc(s.dx)}</th>`).join("")}</tr></thead>` +
    `<tbody>${body}</tbody></table></div></div>`
  );
}

// 진단별 단서 비교를 하나씩 볼지 전체 표로 볼지 — 마지막 선택을 기억하고, 처음이면 휴대폰은 하나씩, 넓은 화면은 전체.
const MX_KEY = "cpx-study-mx";
function matrixMode() {
  try {
    const v = localStorage.getItem(MX_KEY);
    if (v === "one" || v === "all") return v;
  } catch {
    /* 저장소를 못 쓰면 화면 폭으로 정한다 */
  }
  return window.matchMedia && window.matchMedia("(max-width: 640px)").matches ? "one" : "all";
}
function setMatrixMode(v) {
  try {
    localStorage.setItem(MX_KEY, v);
  } catch {
    /* 이번 화면에서만 적용 */
  }
}

// 주제 화면 위의 바로가기 — 한 페이지가 길어 원하는 부분까지 한참 내려야 했다. 위에 붙어 따라온다(style.css .st-jump).
function jumpNav(d) {
  const g = d.guide || {};
  const items = [
    g.summary && ["st-summary", "한눈에"],
    (g.script?.length && ["st-script", "면담 순서"]) || (g.flow?.length && ["st-flow", "면담 흐름"]),
    g.compare?.rows?.length && ["st-compare", "비교표"],
    g.exam?.length && ["st-exam", "진찰"],
    g.plan?.length && ["st-plan", "검사·치료"],
    g.pitfalls?.length && ["st-pitfalls", "놓치기 쉬운 것"],
    d.exams?.length && ["st-exams", "진찰 방법"],
    ["st-matrix", "단서 비교"],
    ["st-qa", "문답"],
    ["st-rubric", "채점 기준"],
  ].filter(Boolean);
  return `<nav class="st-jump" aria-label="이 주제 바로가기">${items.map(([id, label]) => `<a href="#" data-jump="${id}">${esc(label)}</a>`).join("")}</nav>`;
}

// 진단을 가리는 주제가 아니라 상황을 다루는 주제 — 나쁜 소식 전하기는 시나리오가 "감별 진단"이 아니라 전할 상황이다(2026-12-09 3차 점검).
const SITUATION_TOPICS = new Set(["12-breaking-bad-news"]);
const dxWord = (key) => (SITUATION_TOPICS.has(key) ? "상황" : "감별 진단");

// 사람이 쓴 면담 가이드 — 한눈에 보기, 단계별 질문 흐름, 감별 비교표, 놓치기 쉬운 것.
function guideHtml(g, key = "") {
  if (!g) return "";
  const situ = SITUATION_TOPICS.has(key);
  const sm = g.summary || {};
  const summary =
    `<div class="guide-summary">` +
    // 항목 안에도 "고령·흡연"처럼 가운뎃점이 있어, " · "로 이어 붙이면 어디서 끊기는지 읽기 어려웠다 — 응급은 한 줄씩, 흔한 원인은 칩으로.
    (sm.emergency?.length
      ? `<div class="guide-row"><span class="tag tag-danger">${situ ? "먼저 챙길 것" : "먼저 가릴 응급"}</span><ul class="guide-emergency">${sm.emergency.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`
      : "") +
    (sm.common?.length
      ? `<div class="guide-row"><span class="tag">${situ ? "나오는 상황" : "흔한 원인"}</span><span class="guide-chips">${sm.common.map((x) => `<span class="guide-chip">${esc(x)}</span>`).join("")}</span></div>`
      : "") +
    (sm.strategy ? `<p class="guide-strategy">${esc(sm.strategy)}</p>` : "") +
    `</div>`;
  // 면담 흐름 — 한 단계가 여러 줄(답에 따른 갈래)을 차지하는 표. 단계·질문 칸은 rowspan 으로 묶는다.
  const flow = (g.flow || [])
    .map((f, i) => {
      const sorts = f.sorts && f.sorts.length ? f.sorts : [{ if: "", then: "" }];
      const n = sorts.length;
      const head =
        `<th rowspan="${n}" class="flow-step"><span class="guide-num">${i + 1}</span> ${esc(f.step)}` +
        (f.why ? `<div class="flow-why">${esc(f.why)}</div>` : "") +
        `</th>` +
        `<td rowspan="${n}" class="flow-ask">${(f.ask || []).map((q) => `<div>“${esc(q)}”</div>`).join("")}</td>`;
      return sorts
        .map((x, j) => `<tr${j === 0 ? ' class="flow-first"' : ""}>${j === 0 ? head : ""}<td>${esc(x.if)}</td><td class="flow-dx">${esc(x.then)}</td></tr>`)
        .join("");
    })
    .join("");
  // 면담 순서 — 실제로 물을 순서대로 A(도입)→G(마무리) 카테고리별 질문 목록. 번호는 카테고리를 넘어 이어진다.
  // ext 는 카드에 없어도 이 질문으로 배제해야 하는 질환이다.
  let qn = 0;
  // 가이드 질문은 한 줄에 여러 질문이 묶여 있는 경우가 많다. 실제 면담에서는 하나씩 묻도록
  // 물음표마다 줄을 나누고, 여러 항목을 쉼표·"~이나"로 나열한 문장에는 "하나씩" 표시를 붙인다.
  // ("A인가요, B인가요?" 같은 양자택일 질문과 안내 문장은 표시하지 않는다.)
  const qLines = (q) =>
    (String(q).match(/[^?？]+[?？]?/g) || [])
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => {
        const list = /[?？]$/.test(s) && !/^\(|안녕|입니다\./.test(s) && !/요\s*[,，]|듯\s*[,，]/.test(s) &&
          /[,，]|[가-힣]이나\s/.test(s);
        return `<div class="script-q">“${esc(s)}”${list ? ' <span class="one-by-one" title="실제 면담에서는 항목을 하나씩 따로 묻습니다">하나씩</span>' : ""}</div>`;
      })
      .join("");
  const script = (g.script || [])
    .map(
      (cat) =>
        `<section class="script-cat" id="st-cat-${esc(cat.cat)}">` +
        `<h4><span class="cat-letter">${esc(cat.cat)}</span> ${esc(cat.title)}</h4>` +
        (cat.note ? `<p class="hint">${esc(cat.note)}</p>` : "") +
        `<ol class="script-qs" start="${qn + 1}">` +
        (cat.qs || [])
          .map((x) => {
            qn++;
            return (
              `<li${x.hint || x.ext?.length ? ' class="has-note"' : ""}>${qLines(x.q)}` +
              (x.hint ? `<div class="script-hint">${esc(x.hint)}</div>` : "") +
              (x.ext?.length ? `<div class="script-ext"><span class="script-ext-label">배제</span>${x.ext.map((d) => `<span class="tag tag-danger">${esc(d)}</span>`).join("")}</div>` : "") +
              `</li>`
            );
          })
          .join("") +
        `</ol></section>`
    )
    .join("");
  const c = g.compare;
  const compare = c && c.rows?.length
    ? `<div class="table-wrap"><table class="guide-compare"><thead><tr><th>진단</th>${c.cols.map((x) => `<th>${esc(x)}</th>`).join("")}</tr></thead><tbody>` +
      // data-label — 좁은 화면에서 표를 진단별 카드로 접을 때 칸 이름으로 쓴다 (style.css .guide-compare).
      c.rows.map((r) => `<tr><th>${esc(r.dx)}</th>${r.cells.map((x, i) => `<td data-label="${esc(c.cols[i] || "")}">${esc(x)}</td>`).join("")}</tr>`).join("") +
      `</tbody></table></div>` +
      // 카드에서 확률로 나오는 소견(면담마다 있을 수도 없을 수도)은 표에 ± 를 붙여 두었다.
      (c.rows.some((r) => r.cells.some((x) => String(x).includes("±")))
        ? `<p class="hint">± 표시 소견은 환자에 따라 있을 수도, 없을 수도 있습니다. 없다고 진단을 버리지 마세요.</p>`
        : "")
    : "";
  // 진찰 — 이 주제에서 할 진찰, 하는 방법, 소견별로 생각할 진단. 파일(studyDoc.js)에만 있던 표를 화면에도 싣는다(2026-12-22).
  const exam = g.exam?.length
    ? `<div class="table-wrap"><table class="guide-compare"><thead><tr><th>진찰</th><th>이렇게 한다</th><th>소견 → 생각할 진단</th></tr></thead><tbody>` +
      g.exam.map((r) => `<tr><th>${esc(r.name)}</th><td data-label="이렇게 한다">${esc(r.how)}</td><td data-label="소견 → 생각할 진단">${(r.finds || []).map((x) => `<div>${esc(x)}</div>`).join("")}</td></tr>`).join("") +
      `</tbody></table></div>`
    : "";
  // 진단별 검사와 치료 — 채점표 마무리 칸(검사 계획·치료·교육)을 진단마다 한 줄로. 있는 주제만(2026-12-22).
  const plan = g.plan?.length
    ? `<div class="table-wrap"><table class="guide-compare"><thead><tr><th>진단</th><th>검사</th><th>치료와 교육</th></tr></thead><tbody>` +
      g.plan.map((r) => `<tr><th>${esc(r.dx)}</th><td data-label="검사">${esc(r.tests)}</td><td data-label="치료와 교육">${esc(r.tx)}</td></tr>`).join("") +
      `</tbody></table></div>`
    : "";
  const pit = (g.pitfalls || []).length ? `<ul class="guide-pitfalls">${g.pitfalls.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : "";
  return (
    `<h3 id="st-summary">한눈에 보기</h3>${summary}` +
    (script
      ? `<h3 id="st-script">면담 순서</h3><p class="hint">${situ ? "실제로 말할 순서입니다. 말 아래 작은 글씨는 그 말을 하는 이유와 환자 반응에 따라 이어 갈 방법입니다." : "실제로 물을 순서입니다. 질문 아래 작은 글씨는 답에 따라 생각할 진단, 빨간 <b>배제</b> 표시는 이 주제의 출제 진단이 아니어도 그 질문으로 꼭 지워야 하는 질환입니다."}</p>` +
        `<p class="guide-callout">실제 면담에서는 <b>한 번에 하나씩</b> 묻습니다. 여기 한 번호에 묶인 질문과 <span class="one-by-one">하나씩</span> 표시가 붙은 항목은 확인할 내용을 모아 둔 것이니, 면담 때는 따로따로 물어 보세요. 한 문장에 두세 개를 묶어 물으면 채점에서 감점됩니다.</p>` +
        `<label class="script-toggle"><input type="checkbox" id="stHideToggle"${hideOn() ? " checked" : ""}> 가리기 모드 <span class="hint">— 해설을 가리고, 질문을 눌러 확인합니다</span></label>` +
        `<div class="script${hideOn() ? " hide-hints" : ""}" id="stScript">${script}</div>`
      : "") +
    (!script && flow
      ? `<h3 id="st-flow">면담 흐름</h3><p class="hint">위에서 아래 순서로 묻습니다. 환자의 답에 따라 오른쪽 진단 쪽으로 좁혀집니다.</p>` +
        `<div class="table-wrap"><table class="study-table flow-table"><colgroup><col class="c-step"><col class="c-ask"><col class="c-if"><col class="c-dx"></colgroup><thead><tr><th>단계</th><th>이렇게 묻는다</th><th>이런 답이면</th><th>생각할 진단</th></tr></thead><tbody>${flow}</tbody></table></div>`
      : "") +
    (compare ? `<h3 id="st-compare">${situ ? "상황별 비교표" : "감별 비교표"}</h3>${compare}` : "") +
    (exam ? `<h3 id="st-exam">진찰</h3>${exam}` : "") +
    (plan ? `<h3 id="st-plan">진단별 검사와 치료</h3>${plan}` : "") +
    (pit ? `<h3 id="st-pitfalls">놓치기 쉬운 것</h3>${pit}` : "")
  );
}

// 진찰 방법 카드 — 기본 임상술기 지침(한국의과대학·의학전문대학원협회, 허가받아 사용)을 바탕으로 정리한 진찰 순서.
// 접힌 카드로 두고, 펼치면 단계·말할 문장·놓치기 쉬운 것이 나온다.
function examCardHtml(e, open = false) {
  const steps = (e.steps || [])
    .map((s) => `<div class="ex-step"><h5>${esc(s.title)}</h5><ol>${(s.items || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ol></div>`)
    .join("");
  const say = (e.say || []).length ? `<div class="ex-say"><span class="tag">이렇게 말한다</span>${e.say.map((x) => `<div class="script-q">“${esc(x)}”</div>`).join("")}</div>` : "";
  const tips = (e.tips || []).length ? `<div class="ex-tips"><span class="tag tag-danger">놓치기 쉬운 것</span><ul>${e.tips.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : "";
  return (
    `<details class="study-card exam-card" id="ex-${esc(e.key)}"${open ? " open" : ""}>` +
    `<summary><b>${esc(e.name)}</b>${e.when ? ` <span class="ex-when">${esc(e.when)}</span>` : ""}</summary>` +
    say + steps + tips +
    (e.source ? `<p class="hint ex-src">출처: ${esc(e.source)}</p>` : "") +
    `</details>`
  );
}

// 파일로 받기 단추 — 주제 화면과 시험 대비 세트 화면이 같이 쓴다. what 은 "topic" 또는 "set".
const fileButtons = (what) =>
  `<span class="st-files"><button type="button" class="btn ghost small" data-file="pdf" data-file-of="${what}" title="인쇄 창이 열리면 PDF로 저장을 고르세요">PDF로 저장</button>` +
  `<button type="button" class="btn ghost small" data-file="docx" data-file-of="${what}">Word 파일</button></span>`;

// 가리기 모드 — 면담 순서의 해설·배제 질환을 가리고 질문을 눌러 하나씩 확인한다. 켜 둔 상태는 이 브라우저에만 기억한다.
const HIDE_KEY = "cpx.study.hide";
function hideOn() {
  try {
    return localStorage.getItem(HIDE_KEY) === "1";
  } catch {
    return false;
  }
}
function setHide(on) {
  try {
    localStorage.setItem(HIDE_KEY, on ? "1" : "0");
  } catch {
    /* 저장이 막힌 브라우저에서도 이번 화면에서는 동작한다 */
  }
}

// 계통 묶음(TOPIC_GROUPS)은 면담 주제 고르기와 같이 쓰려고 topics.js 로 옮겼다.

// 기록을 주제별로 모은다 — {횟수, 최고 점수}. 기록의 topic 은 모델이 적은 값이라 matchTopic 으로 맞춘다.
function practiceByTopic(rows) {
  const by = new Map();
  for (const r of rows || []) {
    const t = matchTopic(r.topic);
    if (!t) continue;
    const cur = by.get(t.name) || { count: 0, best: null };
    cur.count++;
    // 최고 점수는 AI 채점 기록만(친구 연습은 횟수에만 센다).
    if (typeof r.totalScore === "number" && !isFriendRecord(r) && (cur.best === null || r.totalScore > cur.best)) cur.best = r.totalScore;
    by.set(t.name, cur);
  }
  return by;
}

const band = (v) => (v >= 90 ? 4 : v >= 80 ? 3 : v >= 70 ? 2 : 1);

// 주제를 고르기 전 첫 화면 — 계통별 카드와 진도.
/**
 * 국시원 임상표현 48개 + 기본진료술기 3개와 이 사이트 주제의 대응. 번호 하나에 두 주제가 묶인 것(2·20·25·26·33·34·35)은
 * 사이트에서 따로 연습하므로 주제 수가 48개보다 많다. 공부 자료가 없는 번호(나쁜 소식 전하기, 기본진료술기)는 따로 표시한다.
 * 묶인 번호의 국시원 공식 제목은 여기 적지 않는다 — 원문이 없어 두 주제 이름을 이어 보여 준다.
 */
export function khpiHtml(studyTopics) {
  const have = new Set((studyTopics || []).map((t) => t.name));
  const groups = new Map(); // "2" → [TOPICS 항목]
  for (const t of TOPICS) {
    const n = t.num.split("-")[0];
    if (!groups.has(n)) groups.set(n, []);
    groups.get(n).push(t);
  }
  // 번호 하나에 주제가 둘이면 그 번호 옆에 하위 번호(2-1, 2-2)를 겹쳐 적는다 — 48개 번호는 그대로 보이고,
  // 주제 이름 속 "/"(관절통증/부기)와도 헷갈리지 않게.
  const name = (t) => `${esc(t.name)}${have.has(t.name) ? "" : ` <span class="khpi-none">(사이트 주제 없음)</span>`}`;
  const item = (t) => `<li><span class="khpi-num">${esc(t.num)}</span>${name(t)}</li>`;
  const line = (n, list) =>
    list.length === 1
      ? item(list[0])
      : `<li><span class="khpi-num">${esc(n)}</span><ul class="khpi-sub">${list
          .map((t) => `<li><span class="khpi-num">${esc(t.num)}</span>${name(t)}</li>`)
          .join("")}</ul></li>`;
  const main = [...groups].filter(([n]) => Number(n) <= 48);
  const skills = groups.get("49") || [];
  const splitCount = main.filter(([, list]) => list.length > 1).length;
  return (
    `<details class="study-card khpi"><summary>국시원 임상표현 48개 + 기본진료술기 3개와 이 사이트 주제</summary>` +
    `<p class="hint">번호 하나에 두 주제가 묶인 ${splitCount}개는 성격이 달라 따로 연습합니다. 그래서 사이트 주제는 ${have.size}개입니다. ` +
    `"사이트 주제 없음"은 아직 면담·공부 자료가 없는 항목입니다.</p>` +
    `<h4>임상표현 48개</h4><ol class="khpi-list">${main.map(([n, list]) => line(n, list)).join("")}</ol>` +
    `<h4>기본진료술기 3개</h4><ol class="khpi-list">${skills.map(item).join("")}</ol>` +
    `</details>`
  );
}

function gridHtml(topics, rows, { flat = false } = {}) {
  const stats = practiceByTopic(rows);
  const byName = new Map(topics.map((t) => [t.name, t]));
  const used = new Set();
  // flat: 계통별로 나누지 않고 받은 순서 그대로 한 묶음 (시험 대비 세트 보기)
  const groups = flat ? [["", topics]] : TOPIC_GROUPS.map(([g, names]) => [g, names.map((n) => byName.get(n)).filter(Boolean)]);
  for (const [, list] of groups) list.forEach((t) => used.add(t.name));
  const rest = topics.filter((t) => !used.has(t.name));
  if (rest.length) groups.push(["기타", rest]);

  const done = topics.filter((t) => stats.get(t.name)?.count).length;
  const pct = topics.length ? Math.round((done / topics.length) * 100) : 0;
  const card = (t) => {
    const st = stats.get(t.name);
    const meta = st
      ? `<span class="tg-count">${st.count}회 연습</span>${st.best !== null ? `<span class="tg-best">최고</span><span class="score-chip b${band(st.best)}">${st.best}</span>` : ""}`
      : `<span class="tg-new">미연습</span>`;
    // 검색칸에서 쓰는 이름 — 별칭(흉통·요통 등)으로 쳐도 찾아지게 같이 넣는다.
    const q = normalizeTopic([t.name, ...(matchTopic(t.name)?.aliases || [])].join(" "));
    return `<button type="button" class="tg-card${st ? "" : " is-new"}" data-key="${esc(t.key)}" data-q="${esc(q)}">` +
      `<span class="tg-name">${esc(t.name)}</span>` +
      `<span class="tg-sub">${dxWord(t.key)} ${t.count}개</span>` +
      `<span class="tg-meta">${meta}</span></button>`;
  };
  return (
    `<input type="search" class="tg-search" data-tg-search placeholder="주제 검색 (예: 흉통, 두통)" aria-label="주제 검색" autocomplete="off" />` +
    `<p class="hint tg-search-empty hidden">그 이름의 주제가 없습니다.</p>` +
    `<div class="tg-progress"><div class="tg-progress-text"><b>${done} / ${topics.length}</b> 주제 연습 · ${pct}%</div>` +
    `<div class="tg-bar"><span style="width:${pct}%"></span></div></div>` +
    groups
      .filter(([, list]) => list.length)
      .map(([g, list]) => `<section class="tg-group">${g ? `<h3>${esc(g)}</h3>` : ""}<div class="tg-grid">${list.map(card).join("")}</div></section>`)
      .join("")
  );
}

// 결과 창 복습 링크 → 공부 탭 위치. 앞에 있는 것부터 찾아 처음 있는 곳으로 간다.
const SECTION_TARGETS = {
  hpi: ["st-cat-B", "st-flow"],
  redflag: ["st-cat-D", "st-summary"],
  pmh: ["st-cat-E", "st-flow"],
  safety: ["st-cat-G", "st-pitfalls", "st-flow"],
  pe1: ["st-exams"],
  flow: ["st-script", "st-flow"],
};

// 복습 카드 상태(상자 번호·다음 볼 날) — 이 브라우저에 계정별로 두고, 계정(flashState/{uid})과 맞춘다(아래 pullFlash).
const FLASH_KEY = "cpx.flash.v1";
function loadFlashState(uid) {
  try {
    return JSON.parse(localStorage.getItem(`${FLASH_KEY}.${uid || "anon"}`) || "{}") || {};
  } catch {
    return {};
  }
}
function saveFlashState(uid, st) {
  try {
    localStorage.setItem(`${FLASH_KEY}.${uid || "anon"}`, JSON.stringify(st));
  } catch {
    /* 저장 못 해도 이번 복습은 그대로 넘긴다 */
  }
}
// 카드 칸 → 채점문 항목 이름(지난번 근거 찾기용). 핵심 진찰 수기는 1·2 둘 다 본다.
const ITEM_LABELS = Object.fromEntries(SECTIONS.flatMap((s) => s.items.map(([k, l]) => [k, [l]])));
ITEM_LABELS.pe1 = ["핵심 진찰 수기 1", "핵심 진찰 수기 2"];

// 인쇄(PDF 로 저장) — 문서를 #printDoc 에 넣고 화면의 나머지는 인쇄에서 뺀다(style.css 의 .printing-study).
// 저장할 때 파일 이름으로 쓰이도록 쪽 제목을 잠깐 바꾼다.
function printDoc(name, html) {
  let box = $("printDoc");
  if (!box) {
    box = document.createElement("div");
    box.id = "printDoc";
    document.body.appendChild(box);
  }
  box.innerHTML = html;
  const root = document.documentElement;
  const title = document.title;
  document.title = name;
  root.classList.add("printing-study");
  let timer = null;
  const done = () => {
    clearTimeout(timer);
    window.removeEventListener("afterprint", done);
    root.classList.remove("printing-study");
    if (document.title === name) document.title = title;
    box.innerHTML = "";
  };
  window.addEventListener("afterprint", done);
  window.print();
  // afterprint 를 안 쏘는 브라우저 대비. 아이폰은 인쇄 창이 떠 있는 동안에도 스크립트가 돌아, 짧으면 미리보기가 비어 버린다.
  timer = setTimeout(done, 120000);
}

// flashCloud — { load(uid) → Promise<cards|null>, save(uid, cards) → Promise } (app.js, Firestore flashState/{uid}).
export function initStudyTab({ onStartInterview, canInterview, getRecords, loadEval, getUid, flashCloud, onNavigate } = {}) {
  const select = $("stTopic");
  const body = $("stBody");
  const startBtn = $("stStart");
  if (!select || !body) return { refresh() {} };
  let indexReady = null; // 목록은 한 번만 받는다. 결과 창에서 바로 열 때도 목록이 다 찬 뒤에 고르도록 promise 를 나눠 쓴다.
  let current = null;
  let topics = []; // study/index.json 의 주제 목록
  // 지금 화면을 히스토리에 남긴다(app.js) — { topic } · { exams } · { flash } · null(목록). 뒤로 가기는 restore 가 되살린다.
  const nav = (st, opts) => onNavigate && onNavigate(st, opts);
  // 목록에서 보던 자리와 검색어 — 주제를 보고 돌아오면 그대로 이어서 고르게.
  let listView = { y: 0, q: "" };
  let examsOpen = false; // 진찰 방법 모음을 보는 중
  const listShown = () => !!body.querySelector("[data-tg-search]");
  function rememberList() {
    if (listShown()) listView = { y: window.scrollY, q: body.querySelector("[data-tg-search]").value };
  }
  async function backToList() {
    flash = null;
    examsOpen = false;
    select.value = "";
    await show("");
    if (!listShown()) return;
    if (listView.q) {
      const input = body.querySelector("[data-tg-search]");
      input.value = listView.q;
      filterList(input);
    }
    window.scrollTo({ top: listView.y, behavior: "instant" });
  }
  let setFilter = null; // 시험 대비 세트로 좁혀 보는 중이면 세트 이름("icm")
  // 주제 자료는 한 번 받으면 이 페이지에서는 다시 받지 않는다. 예전에는 열 때마다 서버에 다시 물어
  // (cache: no-cache) 0.2~0.5초, 휴대폰 회선에서는 몇 초씩 "불러오는 중…"이 떠 있었다 (2026-11-24).
  // 카드에 손가락·마우스가 닿는 순간 미리 받기 시작해, 누를 때쯤에는 대개 받아져 있다.
  const topicCache = new Map(); // key → Promise<자료>
  function getTopic(key) {
    if (!topicCache.has(key)) {
      const p = fetch(`study/${encodeURIComponent(key)}.json`, { cache: "no-cache" })
        .then((res) => {
          if (!res.ok) throw new Error(`study_${res.status}`);
          return res.json();
        })
        .catch((err) => {
          topicCache.delete(key); // 실패는 기억하지 않는다 — 다음에 다시 받는다
          throw err;
        });
      topicCache.set(key, p);
    }
    return topicCache.get(key);
  }

  function loadIndex() {
    indexReady ||= fetchIndex();
    return indexReady;
  }
  // 진찰 방법 카드 모음 — 주제를 처음 열 때 한 번 받는다. 없거나 실패하면 빈 목록(주제 화면은 그대로 보인다).
  let examsReady = null;
  function getExams() {
    examsReady ||= fetch("study/exams.json", { cache: "no-cache" })
      .then((res) => {
        if (!res.ok) throw new Error(`exams_${res.status}`); // 빈 목록을 성공처럼 기억하면 새로고침 전까지 비어 있다
        return res.json();
      })
      .then((d) => d.exams || [])
      .catch(() => {
        examsReady = null;
        return [];
      });
    return examsReady;
  }
  async function showExams() {
    current = null;
    examsOpen = true;
    $("stTopicWrap")?.classList.add("hidden");
    startBtn?.classList.add("hidden");
    const exams = await getExams();
    if (!examsOpen) return; // 그새 다른 화면을 열었다
    body.innerHTML =
      `<button type="button" class="btn ghost small st-back" id="stBack">← 주제 목록</button>` +
      `<h3>진찰 방법 모음</h3><p class="hint">여러 주제에서 함께 쓰는 진찰의 순서와 말할 문장입니다. 기본 임상술기 지침을 바탕으로 정리했습니다.</p>` +
      (exams.length ? exams.map((e) => examCardHtml(e)).join("") : `<p class="hint">아직 준비된 카드가 없습니다.</p>`);
  }
  // ---------- 놓친 항목 복습 카드 (flashcards.js) ----------
  let flash = null; // { cards, queue, i, flipped, retried:Set, data:Map(card.id → 뒷면 자료), done }
  const uid = () => (getUid ? getUid() : "") || "anon";
  // 폰·PC 가 같은 복습 상태를 보게 계정 사본과 합친다(2026-12-18). 카드 목록을 처음 그릴 때와 복습을 시작할 때 받아 오고,
  // 카드를 넘기면 몇 초 모았다가 올린다(카드마다 쓰면 하루 쓰기 한도를 빨리 쓴다). 실패해도 이 기기 상태로 그대로 쓴다.
  let flashPulled = { uid: "", at: 0 };
  let flashPushTimer = null;
  async function syncFlash() {
    const u = uid();
    if (!flashCloud || u === "anon") return;
    const cloud = (await flashCloud.load(u)) || {};
    const local = loadFlashState(u);
    const merged = pruneFlashState(mergeFlashStates(local, cloud));
    if (!sameFlashState(merged, local)) saveFlashState(u, merged);
    if (!sameFlashState(merged, cloud)) await flashCloud.save(u, merged);
  }
  // 받는 중이면 그 약속을 나눠 쓴다 — 예전에는 받기 시작하면서 "받았다"고 적어, 그 사이 카드를 열면 이 기기의 옛 상태로 나오고
  // 다른 기기에서 미뤄 둔 간격을 덮어썼다(2026-12-23 검수).
  let flashPulling = null;
  function pullFlash(maxAgeMs = Infinity) {
    const u = uid();
    if (!flashCloud || u === "anon") return Promise.resolve();
    if (flashPulling?.uid === u) return flashPulling.done;
    if (flashPulled.uid === u && Date.now() - flashPulled.at < maxAgeMs) return Promise.resolve();
    const mine = { uid: u };
    mine.done = syncFlash()
      .then(() => {
        flashPulled = { uid: u, at: Date.now() };
        refreshFlashBadge();
      })
      .catch((err) => console.warn("복습 카드 상태 맞추기 실패", err?.code || err?.message))
      .finally(() => {
        if (flashPulling === mine) flashPulling = null;
      });
    flashPulling = mine;
    return mine.done;
  }
  function pushFlashSoon() {
    if (!flashCloud) return;
    clearTimeout(flashPushTimer);
    flashPushTimer = setTimeout(flushFlash, 4000);
  }
  function flushFlash() {
    if (!flashPushTimer) return;
    clearTimeout(flashPushTimer);
    flashPushTimer = null;
    syncFlash().catch((err) => console.warn("복습 카드 상태 올리기 실패", err?.code || err?.message));
  }
  window.addEventListener("pagehide", flushFlash);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushFlash();
  });
  function flashBadgeHtml() {
    const cards = buildDeck(getRecords ? getRecords() : []);
    const due = cards.length ? dueCards(cards, loadFlashState(uid())).length : 0;
    return `놓친 항목 카드${due ? ` <b class="fc-due">${due}</b>` : ""}`;
  }
  function refreshFlashBadge() {
    const btn = body.querySelector("[data-flash]");
    if (btn) btn.innerHTML = flashBadgeHtml();
  }
  function flashEntryHtml() {
    const cards = buildDeck(getRecords ? getRecords() : []);
    if (!cards.length) return "";
    pullFlash(); // 이 페이지에서 처음이면 계정 사본을 받아 와 숫자를 다시 그린다
    return `<button type="button" class="btn ghost small" data-flash>${flashBadgeHtml()}</button>`;
  }
  async function startFlash(all = false) {
    // 다른 기기에서 넘긴 카드가 또 나오지 않게, 1분 넘게 지났으면 계정 사본을 다시 받는다(느리면 2.5초만 기다린다).
    await Promise.race([pullFlash(60 * 1000), new Promise((r) => setTimeout(r, 2500))]);
    current = null;
    examsOpen = false;
    select.value = "";
    $("stTopicWrap")?.classList.add("hidden");
    startBtn?.classList.add("hidden");
    const cards = buildDeck(getRecords ? getRecords() : []);
    const st = loadFlashState(uid());
    const queue = all ? cards.slice().sort((a, b) => b.misses - a.misses || b.lastMiss.at - a.lastMiss.at) : dueCards(cards, st);
    flash = { cards, queue, i: 0, flipped: false, retried: new Set(), data: new Map(), done: 0 };
    drawFlash();
    window.scrollTo({ top: 0 });
  }
  function flashListHtml(cards, st) {
    if (!cards.length) return "";
    const rows = cards
      .slice()
      .sort((a, b) => b.misses - a.misses || (a.topic || "").localeCompare(b.topic || "", "ko"))
      .map(
        (c) =>
          `<tr><td>${esc(c.topic || "공통")}</td><td>${esc(cardLabel(c))}</td><td>${c.misses}번</td><td>${esc(nextText(c, st))}</td></tr>`
      )
      .join("");
    return (
      `<details class="study-card fc-list"><summary>카드 전체 ${cards.length}장</summary>` +
      `<div class="table-scroll"><table class="fc-table"><thead><tr><th>주제</th><th>항목</th><th>놓친 횟수</th><th>다음</th></tr></thead><tbody>${rows}</tbody></table></div></details>`
    );
  }
  function drawFlash() {
    if (!flash) return;
    const { cards, queue, i, flipped } = flash;
    const st = loadFlashState(uid());
    const head =
      `<button type="button" class="btn ghost small st-back" id="stBack">← 주제 목록</button>` +
      `<h3>놓친 항목 복습 카드</h3>` +
      `<p class="hint">면담 채점에서 X·△를 받은 항목을 주제별로 모았습니다. 앞면을 보고 떠올린 뒤 카드를 눌러 확인하세요. ` +
      `"알았어요"를 누르면 ${INTERVALS.slice(1, 4).join("일 → ")}일 … 간격으로 다시 나옵니다.</p>`;
    if (!cards.length) {
      const any = (getRecords ? getRecords() : []).some((r) => r && r.marks);
      body.innerHTML =
        head +
        `<p class="empty">${any ? "놓친 항목이 없습니다. 지금까지 채점된 면담에서 모든 항목을 챙겼어요." : "아직 항목별로 채점된 면담이 없습니다. 면담을 끝내고 평가까지 받으면 놓친 항목이 여기에 모입니다."}</p>`;
      return;
    }
    if (i >= queue.length) {
      const left = dueCards(cards, st).length;
      body.innerHTML =
        head +
        `<div class="fc-done"><b>${flash.done ? `${flash.done}장을 봤습니다.` : "오늘 볼 카드가 없습니다."}</b>` +
        `<p class="hint">${left ? `아직 오늘 볼 카드가 ${left}장 남았습니다.` : "다음 카드는 정해진 날에 다시 나옵니다. 새로 놓친 항목이 생기면 바로 추가됩니다."}</p>` +
        `<div class="fc-actions">${left ? `<button type="button" class="btn small primary" data-flash>이어서 보기</button>` : ""}` +
        `<button type="button" class="btn small" data-flash-all>모든 카드 다시 보기</button></div></div>` +
        flashListHtml(cards, st);
      return;
    }
    const card = queue[i];
    const data = flash.data.get(card.id);
    const canStudy = card.topic && topics.some((t) => t.name === card.topic);
    body.innerHTML =
      head +
      `<div class="fc-progress"><span>${i + 1} / ${queue.length}</span><span class="fc-track"><span style="width:${Math.round((i / queue.length) * 100)}%"></span></span></div>` +
      `<div class="fc-card${flipped ? " flipped" : ""}"${flipped ? "" : ` data-fc-flip role="button" tabindex="0" aria-label="카드 뒤집기"`}>` +
      `<div class="fc-front">${frontHtml(card)}</div>` +
      (flipped ? `<div class="fc-back">${backHtml(card, data || { loading: true }) || `<p class="hint">이 항목은 정리된 자료가 없습니다.</p>`}</div>` : `<p class="fc-tap hint">떠올렸으면 눌러서 뒤집기</p>`) +
      `</div>` +
      `<div class="fc-actions">` +
      (flipped
        ? `<button type="button" class="btn small" data-fc-grade="0">다시 볼래요</button><button type="button" class="btn small primary" data-fc-grade="1">알았어요</button>` +
          (canStudy ? `<button type="button" class="btn ghost small" data-fc-study>공부 탭에서 보기</button>` : "")
        : `<button type="button" class="btn small primary" data-fc-flip>뒤집기</button>`) +
      `</div>` +
      flashListHtml(cards, st);
    if (flipped && !data) loadBack(card);
  }
  // 뒷면 자료 — 주제 공부 자료·진찰 방법, 지난번 채점문의 근거와 코칭. 다 받으면 그 카드가 아직 떠 있을 때만 다시 그린다.
  async function loadBack(card) {
    const out = {};
    const jobs = [];
    if (card.topic) {
      jobs.push(
        loadIndex()
          .then(() => {
            const t = topics.find((x) => x.name === card.topic);
            return t ? getTopic(t.key) : null;
          })
          .then(async (d) => {
            if (!d) return;
            out.study = d;
            if (card.key === "pe1" && d.exams?.length) {
              const all = await getExams();
              out.exams = d.exams.map((k) => all.find((e) => e.key === k)).filter(Boolean);
            }
          })
          .catch(() => {})
      );
    }
    const rec = (getRecords ? getRecords() : []).find((r) => r.id === card.lastMiss.recordId);
    if (rec && loadEval) {
      jobs.push(
        Promise.resolve(loadEval(rec))
          .then((text) => {
            if (!text) return;
            const items = parseEvalItems(text);
            out.reason = (ITEM_LABELS[card.key] || []).map((l) => findReason(items, l)).filter(Boolean).join(" / ");
            out.coach = splitCoaching(text).rows;
          })
          .catch(() => {})
      );
    }
    await Promise.all(jobs);
    if (!flash) return;
    flash.data.set(card.id, out);
    if (flash.queue[flash.i]?.id === card.id && flash.flipped) drawFlash();
  }
  function gradeFlash(knew) {
    const card = flash.queue[flash.i];
    saveFlashState(uid(), review(loadFlashState(uid()), card, knew));
    pushFlashSoon();
    // "다시 볼래요"는 이번 묶음 끝에 한 번 더 넣는다.
    if (!knew && !flash.retried.has(card.id)) {
      flash.retried.add(card.id);
      flash.queue.push(card);
    }
    flash.done += 1;
    flash.i += 1;
    flash.flipped = false;
    drawFlash();
  }

  async function fetchIndex() {
    try {
      const res = await fetch("study/index.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(`study_${res.status}`);
      const data = await res.json();
      topics = data.topics || [];
      for (const t of topics) {
        const opt = document.createElement("option");
        opt.value = t.key;
        opt.textContent = `${t.name} (${t.count})`;
        opt.dataset.name = t.name;
        select.appendChild(opt);
      }
    } catch (err) {
      indexReady = null;
      body.innerHTML = `<p class="err">공부 자료를 불러오지 못했습니다. 잠시 후 다시 시도해주세요.</p>`;
      console.warn("공부 자료 목록 실패", err);
    }
  }

  async function show(key) {
    current = null;
    examsOpen = false;
    // 주제 선택칸(stTopic)은 지금 연 주제를 기억하는 데만 쓰고 화면에는 내지 않는다 — "← 주제 목록" 버튼과
    // 같은 일을 하는 칸이 둘이라 헷갈렸다(2026-12-01). 주제 이름은 아래 제목으로 보인다.
    $("stTopicWrap")?.classList.add("hidden");
    startBtn?.classList.add("hidden");
    if (!key) {
      await loadIndex();
      if (select.value || flash || examsOpen) return; // 그새 주제를 골랐거나 복습 카드·진찰 모음을 열었다
      const set = setFilter && EXAM_SETS[setFilter];
      const shown = set ? set.topics.map((n) => topics.find((t) => t.name === n)).filter(Boolean) : topics;
      body.innerHTML = topics.length
        ? `<div class="st-setbar"><span class="hint">주제를 고르거나, 여러 주제에 함께 쓰는 진찰 순서를 보세요.</span>` +
          `<span class="st-setbar-btns">${flashEntryHtml()}<button type="button" class="btn ghost small" data-exams>진찰 방법 모음</button></span></div>` +
          (set
            ? `<div class="st-setbar"><b>${esc(set.label)} ${shown.length}개 주제</b>` +
              `<span class="st-setbar-btns">${fileButtons("set")}<button type="button" class="btn ghost small" data-set-clear>전체 주제 보기</button></span></div>` +
              gridHtml(shown, getRecords ? getRecords() : [], { flat: true })
            : gridHtml(topics, getRecords ? getRecords() : []) + khpiHtml(topics))
        : `<p class="hint">주제를 고르면 감별 진단과 진단마다 핵심 단서, 채점표가 나옵니다.</p>`;
      return;
    }
    if (!topicCache.has(key)) body.innerHTML = `<p class="hint">불러오는 중…</p>`;
    try {
      const d = await getTopic(key);
      const allExams = d.exams?.length ? await getExams() : [];
      if (select.value !== key) return; // 그새 다른 주제를 골랐다
      current = d;
      const myExams = (d.exams || []).map((k) => allExams.find((e) => e.key === k)).filter(Boolean);
      const examsHtml = myExams.length
        ? `<h3 id="st-exams">진찰 방법</h3><p class="hint">이 주제에서 쓰는 진찰입니다. 눌러서 순서와 말할 문장을 펼쳐 보세요.</p>` + myExams.map((e) => examCardHtml(e)).join("")
        : "";
      // 가이드가 있으면 질문 흐름과 비교표가 중심이고, 진단별 카드는 "자세히", 채점표는 접어 둔다.
      // 가이드가 아직 없는 주제는 감별 목록과 진단별 카드가 중심이다.
      const dxList = `<ol class="study-dx">${d.scenarios.map((s) => `<li>${esc(s.dx)}</li>`).join("")}</ol>`;
      const topicName = select.selectedOptions[0]?.dataset.name || d.topic || "";
      body.innerHTML =
        `<button type="button" class="btn ghost small st-back" id="stBack">← 주제 목록</button>` +
        `<h2 class="st-title">${esc(topicName)}</h2><p class="hint st-title-sub">${dxWord(d.key)} ${d.scenarios.length}가지</p>` +
        fileButtons("topic") +
        jumpNav(d) +
        (d.guide
          ? guideHtml(d.guide, d.key)
          : `<h3>감별 진단 ${d.scenarios.length}가지</h3>${dxList}<p class="hint">면담에서는 이 가운데 하나가 무작위로 나옵니다. 이 주제의 면담 흐름 가이드는 준비 중입니다.</p>`) +
        examsHtml +
        `<h3 id="st-matrix">진단별 단서 비교</h3><p class="hint">면담에서 환자가 실제로 말하는 내용과 진찰 소견입니다. 진단을 하나씩 골라 보거나, 전체 표로 견주어 볼 수 있습니다.</p>` +
        matrixHtml(d.scenarios) +
        `<h3 id="st-qa">진단별 문답</h3><p class="hint">진단마다 꼭 물어야 하는 질문과 환자의 답입니다.</p>` +
        d.scenarios.map(scenarioCard).join("") +
        `<details class="study-card study-rubric" id="st-rubric"><summary>채점 기준 보기${d.commonChecklist ? " (공통)" : ""}</summary>` +
        `<p class="hint">${d.commonChecklist ? "면담 뒤 평가에 쓰는 표입니다." : "면담 뒤 평가에 쓰는 표 가운데 이 주제에만 있는 부분입니다(100점 중 49점). 나머지 51점은 모든 주제가 같습니다 — 도입 5, 환자의 생각·걱정·기대 6, 과거력·약·가족·생활 12, 진찰 동의 3, 활력징후 5, 환자와의 관계(공감·요약·끝인사 등) 20."} 위의 흐름을 익힌 뒤 확인용으로 보세요.</p>` +
        `<div class="study-checklist md">${renderMarkdown(studentChecklist(d.checklist))}</div></details>`;
      if (canInterview && canInterview()) startBtn?.classList.remove("hidden");
    } catch (err) {
      body.innerHTML = `<p class="err">이 주제의 공부 자료를 불러오지 못했습니다.</p>`;
      console.warn("공부 자료 실패", key, err);
    }
  }

  // ---------- 파일로 받기 (studyDoc.js) ----------
  async function fileBlocks(what) {
    if (what === "topic") return { title: current.name, blocks: topicBlocks(current, current.exams?.length ? await getExams() : []) };
    const set = EXAM_SETS[setFilter];
    const keys = set.topics.map((n) => topics.find((t) => t.name === n)?.key).filter(Boolean);
    const [exams, ...list] = await Promise.all([getExams(), ...keys.map(getTopic)]);
    const title = `${set.label} ${list.length}개 주제`;
    return { title, blocks: setBlocks(title, list, exams) };
  }
  async function saveFile(btn) {
    const { file, fileOf } = btn.dataset;
    if (btn.disabled || (fileOf === "topic" ? !current : !EXAM_SETS[setFilter])) return;
    btn.disabled = true;
    try {
      const { title, blocks } = await fileBlocks(fileOf);
      const name = docName(title);
      if (file === "docx") downloadText(`${name}.docx`, blocksToDocx(blocks, title), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      else printDoc(name, blocksToHtml(blocks));
    } catch (err) {
      console.warn("공부 자료 파일 만들기 실패", err);
      alert("파일을 만들지 못했습니다. 잠시 후 다시 시도해주세요.");
    } finally {
      btn.disabled = false;
    }
  }

  select.addEventListener("change", () => show(select.value));
  // 가리기 모드: 스위치를 바꾸면 펼쳐 둔 것도 다시 가린다. 켜져 있을 때 질문을 누르면 그 질문만 펼치고 접는다.
  body.addEventListener("change", (e) => {
    if (e.target.id !== "stHideToggle") return;
    const on = e.target.checked;
    setHide(on);
    const s = $("stScript");
    s?.classList.toggle("hide-hints", on);
    s?.querySelectorAll("li.revealed").forEach((li) => li.classList.remove("revealed"));
  });
  const prefetch = (e) => {
    const card = e.target.closest && e.target.closest(".tg-card[data-key]");
    if (card) getTopic(card.dataset.key).catch(() => {});
  };
  // 주제 목록 검색: 이름(별칭 포함)에 검색어가 들어간 카드만 남기고, 카드가 하나도 없는 계통 묶음은 숨긴다.
  // 목록만 다시 그린다 — 치던 검색어와 커서는 그대로.
  async function redrawList() {
    const old = body.querySelector("[data-tg-search]");
    const q = old?.value || "";
    const focused = !!old && document.activeElement === old;
    await show("");
    const input = body.querySelector("[data-tg-search]");
    if (!input) return;
    if (q) {
      input.value = q;
      filterList(input);
    }
    if (focused) input.focus({ preventScroll: true });
  }
  function filterList(input) {
    const q = normalizeTopic(input.value);
    let shown = 0;
    body.querySelectorAll(".tg-group").forEach((g) => {
      let n = 0;
      g.querySelectorAll(".tg-card").forEach((c) => {
        const hit = !q || (c.dataset.q || "").includes(q);
        c.classList.toggle("hidden", !hit);
        if (hit) n++;
      });
      g.classList.toggle("hidden", n === 0);
      shown += n;
    });
    body.querySelector(".tg-search-empty")?.classList.toggle("hidden", shown > 0);
  }
  body.addEventListener("input", (e) => {
    if (e.target.matches && e.target.matches("[data-tg-search]")) filterList(e.target);
  });
  body.addEventListener("keydown", (e) => {
    if (flash && (e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches(".fc-card[data-fc-flip]")) {
      e.preventDefault();
      flash.flipped = true;
      drawFlash();
    }
  });
  body.addEventListener("pointerover", prefetch);
  body.addEventListener("touchstart", prefetch, { passive: true });
  body.addEventListener("click", (e) => {
    const li = e.target.closest(".script.hide-hints .script-qs li.has-note");
    if (li) li.classList.toggle("revealed");
    // 주제 카드 → 그 주제 열기, "← 주제 목록" → 카드 화면으로
    const card = e.target.closest(".tg-card");
    if (card) {
      rememberList();
      nav({ topic: card.dataset.key, fromList: true });
      select.value = card.dataset.key;
      show(card.dataset.key);
      window.scrollTo({ top: 0 });
    }
    // 바로가기 — 해시를 바꾸지 않고(#study 라우팅 유지) 그 부분으로 스크롤한다. 채점 기준은 펼쳐서 보여 준다.
    const jump = e.target.closest("[data-jump]");
    if (jump) {
      e.preventDefault();
      const el = $(jump.dataset.jump);
      if (el) {
        if (el.tagName === "DETAILS") el.open = true;
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
    // 진단별 단서 비교 — 하나씩/전체 전환, 하나씩일 때 진단 고르기
    const mode = e.target.closest("[data-mx-mode]");
    if (mode) {
      const box = mode.closest(".mx");
      box.dataset.mode = mode.dataset.mxMode;
      setMatrixMode(mode.dataset.mxMode);
    }
    const dx = e.target.closest("[data-mx-dx]");
    if (dx) {
      const box = dx.closest(".mx");
      box.querySelectorAll(".mx-dx-btn").forEach((b) => b.classList.toggle("on", b === dx));
      box.querySelectorAll(".mx-one").forEach((dl) => dl.classList.toggle("on", dl.dataset.i === dx.dataset.mxDx));
    }
    const fileBtn = e.target.closest("[data-file]");
    if (fileBtn) saveFile(fileBtn);
    if (e.target.closest("[data-exams]")) {
      rememberList();
      nav({ exams: true, fromList: true });
      showExams();
      window.scrollTo({ top: 0 });
    }
    if (e.target.closest("[data-set-clear]")) {
      setFilter = null;
      show("");
    }
    if (e.target.closest("[data-flash]")) {
      if (!flash) {
        rememberList();
        nav({ flash: true, fromList: true });
      }
      startFlash(false);
    }
    if (e.target.closest("[data-flash-all]")) startFlash(true);
    if (flash && e.target.closest("[data-fc-flip]")) {
      flash.flipped = true;
      drawFlash();
    }
    const grade = flash && e.target.closest("[data-fc-grade]");
    if (grade) gradeFlash(grade.dataset.fcGrade === "1");
    if (flash && e.target.closest("[data-fc-study]")) {
      const card = flash.queue[flash.i];
      flash = null;
      nav(null); // openTopic 이 주제를 적어 넣는다
      openTopic(card.topic, card.key);
    }
    if (e.target.closest("#stBack")) {
      // 목록에서 들어왔으면 뒤로 가기와 같다(app.js popstate → restore). 다른 화면에서 바로 왔으면 이 자리를 목록으로 바꾼다.
      if (onNavigate && history.state?.study?.fromList) history.back();
      else {
        nav(null, { replace: true });
        listView = { y: 0, q: "" };
        backToList();
      }
    }
  });
  startBtn?.addEventListener("click", () => {
    if (current && onStartInterview) onStartInterview(current.name);
  });

  return {
    // 홈의 시험 대비 칸 — 세트 주제만 모아 보여 준다. "전체 주제 보기"를 누를 때까지 주제 목록이 세트로 좁혀진다.
    async openSet(name) {
      setFilter = EXAM_SETS[name] ? name : null;
      flash = null; // 복습 카드를 보던 중이면 접는다 — 예전에는 카드가 그대로 남아 세트가 안 열렸다
      examsOpen = false;
      listView = { y: 0, q: "" };
      await loadIndex();
      select.value = "";
      await show("");
    },
    // 탭을 열 때 부른다 — 목록은 처음 한 번만 받는다.
    refresh() {
      loadIndex();
      if (!select.value && !flash && !examsOpen && !listShown()) show("");
      else if (listShown()) redrawList();
    },
    // 홈의 "주제 보기·주제 목록" — 보던 주제나 카드가 있어도 목록을 연다.
    openList() {
      setFilter = null;
      listView = { y: 0, q: "" };
      return backToList();
    },
    // 뒤로·앞으로 가기, 새로고침 — 히스토리에 남긴 화면을 다시 연다.
    async restore(st) {
      if (st?.topic) {
        flash = null;
        await loadIndex();
        if (![...select.options].some((o) => o.value === st.topic)) return backToList();
        if (select.value === st.topic && current) return;
        select.value = st.topic;
        await show(st.topic);
        window.scrollTo({ top: 0, behavior: "instant" });
      } else if (st?.exams) {
        flash = null;
        select.value = "";
        await showExams();
      } else if (st?.flash) {
        if (!flash) await startFlash(false);
      } else if (!listShown()) await backToList();
    },
    // 기록이 바뀌면(처음 불러올 때 포함) 주제 카드의 연습 횟수·점수를 다시 그린다. 주제를 열어 둔 중이면 건드리지 않는다.
    recordsChanged() {
      // 복습 카드를 보다 새로고침하면 기록이 오기 전에 카드가 0장으로 열린다 — 기록이 오면 다시 만든다.
      if (flash && !flash.done && !flash.cards.length) {
        startFlash(false);
        return;
      }
      if (topics.length && listShown()) redrawList(); // 진찰 모음·복습 카드를 보는 중이면 건드리지 않는다
    },
    // 면담 결과 창의 "복습" 링크가 부른다 — 주제 이름(카드의 topic)으로 주제를 고르고, 가이드의 해당 부분으로 내려간다.
    // section: 채점 항목 쪽 이름(hpi·redflag·pmh) 또는 가이드 부분 이름(summary·compare·pitfalls).
    // 면담 순서(script) 가이드면 해당 카테고리로, 아직 예전 흐름 표인 주제면 흐름 표·한눈에 보기로 간다. 가이드가 없으면 맨 위.
    open: (topicName, section) => openTopic(topicName, section),
    // 놓친 항목 복습 카드 — 결과 창 "복습하기"와 홈의 "카드로 복습"이 부른다.
    openFlash() {
      loadIndex();
      nav({ flash: true }, { replace: true });
      startFlash(false);
    },
  };

  async function openTopic(topicName, section) {
    flash = null;
    await loadIndex();
    const opt = [...select.options].find((o) => o.dataset.name === topicName);
    if (!opt) return;
    nav({ topic: opt.value }, { replace: true });
    select.value = opt.value;
    await show(opt.value);
    const target = (SECTION_TARGETS[section] || [`st-${section}`]).map((id) => $(id)).find(Boolean);
    if (!target) return;
    if (target.tagName === "DETAILS") target.open = true; // 채점 기준(st-rubric) 같은 접힌 칸은 펼쳐서 보여 준다
    // 부드러운 스크롤은 결과 창을 닫고 탭을 바꾸는 중에 끊겨 제자리에 머무는 일이 있었다 — 한 프레임 뒤 바로 옮긴다.
    await new Promise((r) => setTimeout(r, 0)); // requestAnimationFrame 은 창이 가려져 있으면 멈춘다
    target.scrollIntoView({ block: "start" });
    target.classList.add("st-flash");
    setTimeout(() => target.classList.remove("st-flash"), 2000);
  }
}
