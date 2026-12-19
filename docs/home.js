// 홈 탭 — 사이트를 열면 처음 보는 요약 화면.
// 면담 바로 시작, 주제 진도, 최근 점수 추이, 다음에 할 일, 최근 기록을 한 화면에 모은다.
// 자료는 모두 이미 불러온 내 기록(getRecords)과 공부 자료 목록(study/index.json)에서 계산한다.
import { escapeHtml } from "./markdown.js";
import { matchTopic, hasNoPhysicalExam } from "./topics.js";
import { weakItems, isFriendRecord } from "./scoring.js";
import { fmtDateTime, reopenText } from "./export.js";
import { examPlan, examPlanHtml, loadExamDate, saveExamDate } from "./examPlan.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => escapeHtml(String(s ?? ""));
const band = (v) => (v >= 90 ? 4 : v >= 80 ? 3 : v >= 70 ? 2 : 1);
const chip = (v) => (typeof v === "number" ? `<span class="score-chip b${band(v)}">${v}</span>` : "");

// 면담 탭의 AI 설정(interview.js CONFIG_STORAGE). 무료(키 없이)가 아니거나, 저장해 둔 키가 하나라도 있으면
// 이미 본인 키가 있는 사람이다 — 키를 넣어 두고 잠시 무료로 돌아간 사람에게도 안내를 띄우지 않는다.
function usesOwnKey() {
  try {
    if ((localStorage.getItem("cpx-gemini-key") || "").trim()) return true; // 예전 Gemini 전용 시절 저장 위치
    const c = JSON.parse(localStorage.getItem("cpx-ai-config") || "null");
    if (!c) return false;
    const hasKey = Object.values(c.keys || {}).some((k) => typeof k === "string" && k.trim().length > 0);
    return hasKey || !!(c.provider && c.provider !== "free");
  } catch {
    return false;
  }
}

export function initHomeTab({ getRecords, canInterview, onStartInterview, onStudy, onFlash, goto, endpoint, getToken, getFeatures, onStartMock, onStudySet, onOpenRecord, getUid } = {}) {
  const body = $("homeBody");
  if (!body) return { refresh() {} };
  let topics = [];
  let topicsReady = null;
  let status = null; // 워커의 오늘 무료 면담 상태
  let statusAt = 0;

  function loadTopics() {
    topicsReady ||= fetch("study/index.json", { cache: "no-cache" })
      .then((r) => r.json())
      .then((d) => (topics = d.topics || []))
      .catch(() => (topicsReady = null));
    return topicsReady;
  }

  // 오늘 무료 면담이 열려 있는지 — 5분에 한 번만 묻는다.
  async function loadStatus() {
    if (!endpoint || Date.now() - statusAt < 5 * 60 * 1000) return;
    statusAt = Date.now();
    try {
      // 로그인돼 있으면 토큰을 붙여 내 오늘 사용 횟수도 받는다.
      const token = getToken ? await getToken().catch(() => null) : null;
      const res = await fetch(`${endpoint}/interview/ai/status`, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      status = await res.json();
    } catch {
      status = null;
    }
  }

  function render() {
    const rows = (getRecords ? getRecords() : []).slice(); // 최신순으로 온다
    // 점수 추이·주제별 점수·추천은 AI 채점 기록만 — 친구 연습(사람 채점)은 연습 횟수(진도)와 최근 기록에만 넣는다.
    const aiRows = rows.filter((r) => !isFriendRecord(r));
    const scored = aiRows.filter((r) => typeof r.totalScore === "number");
    const canIv = canInterview ? canInterview() : false;

    // --- 시작 ---
    // 무료 면담 안내와 키 넣기는 한도가 찼을 때만 보인다 — 평소에 늘 띄우면 처음 오는 사람에게 키 이야기가 먼저 보였다(2026-12-01).
    const exhausted = !!(status && status.enabled && !status.canStart);
    const hero =
      `<div class="panel home-hero">` +
      `<div class="home-hero-main">` +
      `<h2>연습</h2>` +
      (canIv
        ? `<div class="home-actions"><button type="button" class="btn primary" data-act="start-random">무작위로 면담 시작</button>` +
          `<button type="button" class="btn ghost" data-act="goto" data-view="study">주제 보기</button>` +
          `<button type="button" class="btn ghost" data-act="goto" data-view="friend">친구와 연습</button></div>`
        : // 친구 연습은 AI 를 쓰지 않아 면담 탭이 꺼진 계정에도 연다(2026-12-09).
          `<p class="hint">AI 면담이 꺼진 계정입니다. 관리자에게 문의하세요.</p>` +
          `<div class="home-actions"><button type="button" class="btn ghost" data-act="goto" data-view="friend">친구와 연습 (AI 없이)</button></div>`) +
      (canIv && exhausted
        ? `<p class="hint home-status">오늘 무료 면담을 다 썼습니다 · ${esc(reopenText(status.resetsAt).replace(" 다시 열립니다.", " 다시 열림"))}` +
          (usesOwnKey() ? "" : ` · 내 Gemini 무료 키로는 계속할 수 있습니다. <button type="button" class="btn-link" data-act="own-key">키 넣기</button>`) +
          `</p>`
        : "") +
      `<p class="hint home-help">처음이세요? <button type="button" class="btn-link" data-act="goto" data-view="pair">이용 방법</button>에서 면담·진찰·평가 순서를 볼 수 있습니다.</p>` +
      `</div></div>`;

    // --- 진도 ---
    const stats = new Map();
    for (const r of rows) {
      const t = matchTopic(r.topic);
      if (!t) continue;
      const cur = stats.get(t.name) || { count: 0, best: null, last: null };
      cur.count++;
      if (typeof r.totalScore === "number" && !isFriendRecord(r)) {
        if (cur.best === null || r.totalScore > cur.best) cur.best = r.totalScore;
        if (cur.last === null) cur.last = r.totalScore; // rows 는 최신순 — 처음 만난 것이 가장 최근
      }
      stats.set(t.name, cur);
    }
    const total = topics.length;
    const done = topics.filter((t) => stats.get(t.name)?.count).length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    const progress =
      `<div class="panel home-card">` +
      `<h3>진도</h3>` +
      (total
        ? `<div class="home-big">${done}<span class="home-of"> / ${total}</span></div>` +
          `<div class="tg-bar"><span style="width:${pct}%"></span></div>` +
          `<p class="hint">${total - done ? `미연습 ${total - done}개` : "전 주제 1회 이상 연습"}</p>` +
          `<button type="button" class="btn-link" data-act="goto" data-view="study">주제 목록</button>`
        : `<p class="hint">불러오는 중…</p>`) +
      `</div>`;

    // --- 최근 점수 추이 (최근 10회, 왼쪽이 오래된 것) ---
    const recent = scored.slice(0, 10).reverse();
    const avg = (a) => (a.length ? a.reduce((s, r) => s + r.totalScore, 0) / a.length : null);
    const last5 = avg(scored.slice(0, 5));
    const prev5 = avg(scored.slice(5, 10));
    const delta = last5 !== null && prev5 !== null ? last5 - prev5 : null;
    const trend =
      `<div class="panel home-card">` +
      `<h3>점수 추이</h3>` +
      (recent.length
        ? `<div class="home-big">${last5.toFixed(0)}<span class="home-of">점 · 최근 5회 평균</span></div>` +
          (delta !== null
            ? `<p class="hint home-delta ${delta >= 0 ? "up" : "down"}">직전 5회 대비 ${delta >= 0 ? "+" : ""}${delta.toFixed(1)}</p>`
            : "") +
          // 막대를 누르면 그 면담 기록이 열린다 — 전에는 주제가 마우스를 올릴 때(title)만 보여 폰에서는 알 수 없었다(2026-12-18 재점검).
          `<div class="spark" role="group" aria-label="최근 ${recent.length}회 총점 — 막대를 누르면 그 기록이 열립니다">` +
          recent
            .map((r) => {
              const what = `${r.topic || "무작위"} · ${fmtDateTime(r.createdAt)} · ${r.totalScore}점`;
              return `<button type="button" class="spark-bar b${band(r.totalScore)}" style="height:${Math.max(4, r.totalScore)}%" data-score="${r.totalScore}" data-act="record" data-id="${esc(r.id || "")}" title="${esc(what)}" aria-label="${esc(what)}"></button>`;
            })
            .join("") +
          `</div>` +
          `<p class="hint spark-legend">막대 하나가 면담 한 번(왼쪽이 오래된 것, 누르면 기록) · ` +
          `<span class="spark-li"><span class="spark-key b4"></span>90+</span> <span class="spark-li"><span class="spark-key b3"></span>80+</span> <span class="spark-li"><span class="spark-key b2"></span>70+</span> <span class="spark-li"><span class="spark-key b1"></span>70 미만</span></p>`
        : `<p class="hint">채점 기록 없음</p>`) +
      `</div>`;

    // --- 다음에 할 일 ---
    const todo = [];
    const lastN = scored.slice(0, 10);
    const part = (k, max) => {
      // 진찰이 없는 주제(나쁜 소식 전하기)의 진찰 만점은 실력이 아니라서 신체진찰 비율에서 뺀다.
      const v = lastN.filter((r) => typeof r[k] === "number" && !(k === "peScore" && hasNoPhysicalExam(r.topic)));
      return v.length ? { ratio: v.reduce((s, r) => s + r[k], 0) / (v.length * max), n: v.length } : null;
    };
    // [영역 이름(조사 포함), 점수 비율]
    const parts = [
      ["병력청취가", part("historyScore", 60)],
      ["신체진찰이", part("peScore", 20)],
      ["환자-의사 관계(PPI)가", part("ppiScore", 20)],
    ].filter(([, v]) => v !== null);
    if (parts.length) {
      const [label, v] = parts.sort((a, b) => a[1].ratio - b[1].ratio)[0];
      const name = label.slice(0, -1);
      // 몇 번으로 낸 평균인지 보인다 — 진찰 없는 주제(나쁜 소식)를 빼면 10회 중 1회뿐일 때도 "최근 10회"로 보였다(2026-12-08 UX 평가).
      const basis = v.n < lastN.length && name === "신체진찰" ? `진찰 있는 최근 ${v.n}회` : `최근 ${v.n}회`;
      todo.push(`<li>가장 약한 영역 <b>${esc(name)}</b> — ${basis} 평균 득점 ${Math.round(v.ratio * 100)}%</li>`);
    }
    // 자주 깎이는 채점 항목 (항목별 표시를 저장하기 시작한 2026-11-24 이후 기록부터 센다)
    const wi = weakItems(aiRows)[0];
    if (wi) {
      const t = wi.lastTopic && matchTopic(wi.lastTopic);
      todo.push(
        `<li>자주 깎이는 항목 <b>${esc(wi.label)}</b> — 최근 ${wi.count}회 평균 득점 ${Math.round(wi.ratio * 100)}%` +
          (t
            ? ` · 최근 <b>${esc(t.name)}</b>에서 깎임 <button type="button" class="btn-link" data-act="study" data-topic="${esc(t.name)}">공부</button>` +
              (canIv ? ` · <button type="button" class="btn-link" data-act="start" data-topic="${esc(t.name)}">다시 면담</button>` : "")
            : "") +
          ` · <button type="button" class="btn-link" data-act="flash">놓친 항목 카드</button>` +
          `</li>`
      );
    }
    // 최근 점수가 가장 낮은 주제(2회 이상이 아니어도 마지막 점수 기준)
    const weak = [...stats.entries()].filter(([, s]) => s.last !== null).sort((a, b) => a[1].last - b[1].last)[0];
    if (weak && weak[1].last < 80) {
      todo.push(
        `<li>최근 점수가 가장 낮은 주제 <b>${esc(weak[0])}</b> ${chip(weak[1].last)} ` +
          `<button type="button" class="btn-link" data-act="study" data-topic="${esc(weak[0])}">공부</button>` +
          (canIv ? ` · <button type="button" class="btn-link" data-act="start" data-topic="${esc(weak[0])}">다시 면담</button>` : "") +
          `</li>`
      );
    }
    const fresh = topics.filter((t) => !stats.get(t.name)?.count);
    if (fresh.length) {
      // 하루 동안은 같은 주제를 추천한다(새로고침할 때마다 바뀌면 헷갈린다).
      const day = new Date().getDate();
      const pick = fresh[day % fresh.length];
      todo.push(
        `<li>미연습 주제 <b>${esc(pick.name)}</b> ` +
          `<button type="button" class="btn-link" data-act="study" data-topic="${esc(pick.name)}">공부</button>` +
          (canIv ? ` · <button type="button" class="btn-link" data-act="start" data-topic="${esc(pick.name)}">면담</button>` : "") +
          `</li>`
      );
    }
    const next =
      `<div class="panel home-card home-wide">` +
      `<h3>추천</h3>` +
      (todo.length ? `<ul class="home-todo">${todo.join("")}</ul>` : `<p class="hint">면담 기록이 쌓이면 표시됩니다.</p>`) +
      `</div>`;

    // --- 최근 기록 ---
    const latest = rows.slice(0, 3);
    const recentList =
      `<div class="panel home-card home-wide">` +
      `<div class="panel-header"><h3>최근 기록</h3><button type="button" class="btn-link" data-act="goto" data-view="records">전체 기록</button></div>` +
      (latest.length
        ? `<ul class="home-recent">${latest
            .map((r) => `<li><span class="home-when">${esc(fmtDateTime(r.createdAt))}</span><span class="home-topic"><button type="button" class="btn-link home-open" data-act="record" data-id="${esc(r.id || "")}">${esc(r.topic || "무작위")}</button>${isFriendRecord(r) ? '<span class="pill">친구</span>' : ""}</span>${chip(r.totalScore)}</li>`)
            .join("")}</ul>`
        : `<p class="hint">기록 없음</p>`) +
      `</div>`;

    // --- 시험 대비 모의고사 (실험 기능 — 관리자가 켜야 보인다. 학기말 시험용 일시 기능) ---
    const mockCard =
      canIv && getFeatures && getFeatures().mockExam
        ? `<div class="panel home-mock">` +
          `<h3>ICM 대비 모의고사</h3>` +
          `<p class="hint">시험 범위 10개 주제 중 2문제를 무작위로 뽑아 연달아 면담합니다. 끝나면 두 문제의 점수와 자주 깎인 항목을 한 번에 보여 줍니다.</p>` +
          `<div class="home-actions">` +
          `<button type="button" class="btn primary" data-act="mock" data-mode="answer">정답 질환으로</button>` +
          `<button type="button" class="btn ghost" data-act="mock" data-mode="differential">감별부터 (주호소만 같음)</button>` +
          `<button type="button" class="btn-link" data-act="mock-study">10개 주제 공부하기</button>` +
          `</div>` +
          `<ul class="hint home-mock-modes"><li><b>정답 질환으로</b> — ICM에서 나왔던 진단 그대로의 케이스가 나옵니다.</li>` +
          `<li><b>감별부터</b> — 주호소만 같고 진단은 감별 질환 가운데 무작위로 나옵니다.</li></ul>` +
          `</div>`
        : "";

    // --- 시험일까지 연습 계획 (examPlan.js) — 날짜는 이 기기에 저장 ---
    const examDate = loadExamDate(localStorage, getUid && getUid());
    const planCard = topics.length
      ? examPlanHtml(examPlan({ examDate, topics, stats, rows: aiRows }), examDate, { canIv })
      : "";

    body.innerHTML = hero + mockCard + `<div class="home-grid">${progress}${trend}${planCard}${next}${recentList}</div>`;
  }

  body.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const act = el.dataset.act;
    if (act === "start-random") onStartInterview && onStartInterview("");
    else if (act === "start") onStartInterview && onStartInterview(el.dataset.topic);
    else if (act === "study") onStudy && onStudy(el.dataset.topic);
    else if (act === "flash") onFlash && onFlash();
    else if (act === "record") onOpenRecord && onOpenRecord(el.dataset.id);
    else if (act === "goto") goto && goto(el.dataset.view);
    else if (act === "mock") onStartMock && onStartMock("icm", el.dataset.mode);
    else if (act === "mock-study") onStudySet && onStudySet("icm");
    else if (act === "plan-clear") {
      saveExamDate(localStorage, getUid && getUid(), "");
      render();
    }
    else if (act === "own-key") {
      // 면담 탭의 "AI 변경"(키 입력 화면)을 연다.
      goto && goto("interview");
      setTimeout(() => {
        document.getElementById("btnChangeKey")?.click();
        // "키 넣기"로 왔으면 무료(키 없이) 대신 Google Gemini 를 골라 둔다 — 키 입력 칸과 발급 안내가 바로 보이게.
        const sel = document.getElementById("ivProvider");
        if (sel && [...sel.options].some((o) => o.value === "gemini")) {
          sel.value = "gemini";
          sel.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }, 0);
    }
  });

  // 시험일 저장 — 날짜 칸의 form 제출.
  body.addEventListener("submit", (e) => {
    const f = e.target.closest("[data-plan-form]");
    if (!f) return;
    e.preventDefault();
    saveExamDate(localStorage, getUid && getUid(), f.elements.examDate.value);
    render();
  });

  return {
    // 탭을 열 때·기록이 바뀔 때 부른다.
    // 주제 목록(진도 칸)은 바로 오고 워커 상태(무료 횟수)는 1~2초 걸린다 — 둘을 함께 기다리면 진도가 늘 늦게 떴다(2026-12-09 점검).
    // 그래서 오는 대로 따로 다시 그린다.
    async refresh() {
      render();
      await Promise.all([loadTopics().then(render), loadStatus().then(render)]);
    },
  };
}
