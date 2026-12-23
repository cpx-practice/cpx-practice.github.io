// 놓친 항목 복습 카드(2026-12-09) — 면담 채점에서 X·△ 를 받은 항목을 카드로 모아,
// 앞면에서 떠올리고 뒷면(공부 가이드의 질문·채점 기준·지난번 채점 근거·임상추론 코칭)으로 확인한다.
// 화면·Firestore 를 모르는 순수 함수만 둔다(test/flashcards.test.mjs). 화면은 study.js 의 복습 카드 화면,
// 복습 상태(상자 번호·다음 볼 날)는 이 브라우저 localStorage 에 두고, 계정 사본(flashState/{uid})과 합친다(flashSync.js, 2026-12-18).
import { escapeHtml as esc } from "./markdown.js";
import { SECTIONS, cleanMarks, BAD_NEWS_LABELS } from "./scoring.js";
import { matchTopic } from "./topics.js";

const DAY = 24 * 60 * 60 * 1000;
const dayStart = (ms) => new Date(ms).setHours(0, 0, 0, 0);
const addDays = (ms, n) => {
  const d = new Date(dayStart(ms));
  return d.setDate(d.getDate() + n);
};
/** 상자 번호별 다음 복습까지의 날 수. "알았어요"면 한 칸 올라가고, "다시 볼래요"면 0(오늘 다시). */
export const INTERVALS = [0, 1, 3, 7, 14, 30];
/** 한 번에 넘기는 카드 수. 많이 놓쳤어도 한 번에 끝낼 만큼만. */
export const SESSION_MAX = 20;
export const BAD_NEWS = "나쁜 소식 전하기";

const LABELS = Object.fromEntries(SECTIONS.flatMap((s) => s.items.map(([k, l]) => [k, l])));
LABELS.pe1 = "핵심 진찰 수기";
// 나쁜 소식 전하기는 공통 칸 넷을 SPIKES 항목으로 채점한다(워커 BAD_NEWS_CHECKLIST, scoring.js).
// 이름은 scoring.js BAD_NEWS_LABELS (결과 창 점수표와 같게).
// 공부 자료 채점표(checklist)에서 그 칸에 해당하는 소제목 — 나쁜 소식 전하기는 면담 순서 가이드가 없어 이걸 뒷면에 쓴다.
const BAD_NEWS_SECTIONS = { hpi: ["A", "B"], redflag: ["C"], pmh: ["D"], safety: ["E"] };

// 주제마다 물을 것이 다른 칸은 주제별 카드로, 나머지(도입·ICE·활력징후·동의·PPI)는 어느 주제든 기준이 같아 한 장으로 모은다.
const TOPIC_KEYS = new Set(["hpi", "redflag", "pmh", "safety", "pe1"]);
// 핵심 진찰 수기 1·2 는 어느 진찰이 어느 칸인지 말로 가를 수 없어 한 장으로 합친다.
const cardKeyOf = (k) => (k === "pe2" ? "pe1" : k);
const NO_PE_KEYS = new Set(["consent", "vitals", "pe1"]);

// 공부 가이드 면담 순서(script)의 칸: A 도입, B 특성, C 동반 증상, D 위험 신호, E 과거력, F ICE, G 요약·마무리.
const GUIDE_CATS = { hpi: ["B", "C"], redflag: ["D"], pmh: ["E"], safety: ["G"] };
// 임상추론 코칭(coaching.js)의 칸 → 그 칸을 같이 보여 줄 카드.
const COACH_FOR = { hpi: ["감별진단", "다음엔"], redflag: ["감별진단", "다음엔"], pe1: ["검사"], safety: ["처치·설명"] };

/** 앞면 — 떠올릴 것. {t} 는 주제 이름. */
const ASK = {
  intro: "면담을 시작할 때 무엇을 해야 할까요? 세 가지를 떠올려 보세요.",
  hpi: "「{t}」 현병력에서 꼭 물어야 할 질문을 떠올려 보세요.",
  ice: "환자의 생각·걱정·기대를 각각 어떻게 물을까요?",
  redflag: "「{t}」에서 놓치면 안 되는 위험 신호·배제 질문은 무엇일까요?",
  pmh: "「{t}」에서 과거력·약·가족력·사회력은 무엇을 물을까요?",
  safety: "「{t}」 면담을 마칠 때 무엇을 안내해야 할까요?",
  consent: "진찰을 시작하기 전에 무엇을 말해야 할까요?",
  vitals: "지시문에 제시된 활력징후는 어떻게 다뤄야 할까요?",
  pe1: "「{t}」에서 꼭 해야 할 진찰은 무엇이고, 어떻게 말하며 할까요?",
  rapport: "라포를 만들려면 무엇을 해야 할까요?",
  order: "질문 순서에서 지킬 두 가지는 무엇일까요?",
  empathy: "경청·공감은 어떻게 보여 줄까요?",
  summary: "요약·확인은 언제, 무엇을 해야 할까요?",
  language: "설명할 때 말은 어떻게 해야 할까요?",
  closing: "면담을 어떻게 마무리해야 할까요?",
};
const BAD_NEWS_ASK = {
  ice: "나쁜 소식 면담에서 환자의 생각·걱정·기대는 어떻게 확인할까요?",
  hpi: "소식을 전하기 전에 무엇을 확인하고, 소식은 어떻게 전해야 할까요?",
  redflag: "소식을 들은 환자의 감정에는 어떻게 반응해야 할까요?",
  pmh: "이 시나리오에서 꼭 설명해야 할 다음 단계는 무엇일까요?",
  safety: "나쁜 소식 면담은 어떻게 마무리해야 할까요?",
};

/** 뒷면의 채점 기준 — 워커 refs/checklist.md 와 같은 내용. */
export const CRITERIA = {
  intro: ["자기소개와 신분 확인", "환자 확인 — 이름·나이", "열린 질문으로 방문 목적 시작 (\"어디가 불편해서 오셨어요?\")"],
  hpi: ["주호소 명확화", "발병 시기", "경과·양상", "위치·방사", "악화·완화 요인", "강도 (0~10)", "동반 증상", "과거 유사 증상"],
  ice: [
    "Ideas — 환자가 생각하는 원인 (\"혹시 짚이는 원인이 있으세요?\")",
    "Concerns — 가장 걱정되는 것 (\"가장 걱정되시는 게 뭐예요?\")",
    "Expectations — 오늘 바라는 것 (\"오늘 어떤 도움을 받고 싶으세요?\")",
    "학생이 묻고 답을 들어야 인정 — 환자가 먼저 말한 것은 물은 것이 아니다",
  ],
  redflag: ["주제별 필수 위험 증상 질문", "전신 증상 — 체중 감소·발열·야간 발한"],
  pmh: ["과거 병력·수술력", "복용 약·알레르기", "가족력", "사회력 — 흡연·음주·직업", "해당하면 산과력·월경력"],
  safety: ["나빠지면 어떻게 할지", "다시 와야 할 때", "다음 단계(검사·치료) 안내와, 그 계획을 지금 받을 수 있는지 확인"],
  consent: ["무엇을 왜 진찰하는지 설명", "진찰해도 되는지 동의 구하기"],
  vitals: ["지시문에 제시된 값은 직접 재지 않아도 인정", "이상 값(발열·저혈압·빈맥·빈호흡·저산소)을 진찰·설명·계획에서 다루지 않고 지나치면 △"],
  pe1: ["주제의 핵심 진찰 수기 두 가지를 실제로 하기"],
  rapport: ["인사하고 편안한 분위기 만들기"],
  order: ["열린 질문 → 닫힌 질문 순서", "한 번에 한 가지씩 묻기"],
  empathy: ["말을 끊지 않고 듣기", "감정을 알아채고 말로 표현하기 (\"많이 걱정되셨겠어요\")"],
  summary: ["병력을 요약해 맞는지 확인", "진찰 뒤 결과 요약"],
  language: ["전문용어 대신 쉬운 말로 설명"],
  closing: ["더 궁금한 점이 있는지 묻기", "마무리 인사"],
};

// 나쁜 소식 전하기의 ICE — 칸과 배점은 공통과 같지만 묻는 말이 다르다("짚이는 원인"이 아니라 무엇을 알고 있는지·어디까지 듣고 싶은지).
// 그래서 공통 ICE 카드에 섞지 않고 이 주제 카드로 따로 둔다(2026-12-09 점검).
const BAD_NEWS_CRITERIA = {
  ice: [
    "Ideas — 지금 상황을 어떻게 알고 있는지 (\"검사 결과에 대해 어떻게 들으셨어요?\")",
    "Concerns — 가장 걱정되는 것 (\"가장 걱정되시는 게 뭐예요?\")",
    "Expectations — 어디까지 듣고 싶은지·오늘 바라는 것 (\"결과를 어느 정도까지 자세히 듣고 싶으세요?\")",
    "학생이 묻고 답을 들어야 인정 — 환자가 먼저 말한 것은 물은 것이 아니다",
  ],
};
const BAD_NEWS_OWN = new Set([...Object.keys(BAD_NEWS_LABELS), ...Object.keys(BAD_NEWS_CRITERIA)]);

const MARK_RANK = { X: 2, "△": 1, O: 0 };
const toMs = (ts) => (ts && typeof ts.toMillis === "function" ? ts.toMillis() : typeof ts === "number" ? ts : Date.parse(ts || "") || 0);
export function topicNameOf(topic) {
  const t = String(topic || "").trim();
  return matchTopic(t)?.name || t || "무작위";
}
export function cardLabel(card) {
  return (card.topic === BAD_NEWS && BAD_NEWS_LABELS[card.key]) || LABELS[card.key] || card.key;
}

/**
 * 기록(records 문서, marks 가 있는 것)으로 카드 목록을 만든다. 한 장 = 주제×항목(공통 항목은 항목 하나).
 * card: { id, key, topic("" = 공통), seen, misses, recent(최근 표시 최신순), latest, fixed, lastMiss: {recordId, at, mark, topic, memo} }
 * 놓친 적(X·△)이 있는 칸만 남긴다. 가장 최근 면담에서 O 면 fixed — 오늘 볼 카드에서 빠진다.
 */
export function buildDeck(records) {
  const rows = (records || [])
    .map((r) => ({ r, at: toMs(r && r.createdAt), marks: r && cleanMarks(r.marks) }))
    .filter((x) => x.marks)
    .sort((a, b) => b.at - a.at);
  const cards = new Map();
  for (const { r, at, marks } of rows) {
    const topic = topicNameOf(r.topic);
    // 한 기록 안에서 칸별 가장 나쁜 표시 (pe1·pe2 를 한 장으로 합치므로)
    const worst = new Map();
    for (const [k, m] of Object.entries(marks)) {
      if (m === "N") continue;
      const ck = cardKeyOf(k);
      if (topic === BAD_NEWS && NO_PE_KEYS.has(ck)) continue;
      const prev = worst.get(ck);
      if (!prev || MARK_RANK[m] > MARK_RANK[prev]) worst.set(ck, m);
    }
    for (const [ck, m] of worst) {
      const specific = TOPIC_KEYS.has(ck) || (topic === BAD_NEWS && BAD_NEWS_OWN.has(ck));
      const id = `${specific ? topic : "공통"}|${ck}`;
      let c = cards.get(id);
      if (!c) {
        c = { id, key: ck, topic: specific ? topic : "", seen: 0, misses: 0, recent: [], latest: m, lastMiss: null };
        cards.set(id, c);
      }
      c.seen += 1;
      if (c.recent.length < 3) c.recent.push(m);
      if (m !== "O") {
        c.misses += 1;
        if (!c.lastMiss) c.lastMiss = { recordId: r.id, at, mark: m, topic, memo: typeof r.myMemo === "string" ? r.myMemo.trim() : "" };
      }
    }
  }
  return [...cards.values()]
    .filter((c) => c.misses > 0)
    .map((c) => ({ ...c, fixed: c.latest === "O" }));
}

/** 오늘 볼 카드인지. state 는 { [card.id]: { box, at, due } }. 복습한 뒤에 또 놓쳤으면 바로 다시 본다. */
export function isDue(card, state, now = Date.now()) {
  if (card.fixed) return false;
  const s = state && state[card.id];
  if (!s) return true;
  if (card.lastMiss && card.lastMiss.at > s.at) return true;
  return now >= s.due;
}

/** 오늘 볼 카드 — 처음 보는 카드, 많이 놓친 카드, 최근에 놓친 카드 순. 많아도 SESSION_MAX 장까지. */
export function dueCards(cards, state, now = Date.now(), max = SESSION_MAX) {
  return cards
    .filter((c) => isDue(c, state, now))
    .sort((a, b) => Number(!!(state && state[a.id])) - Number(!!(state && state[b.id])) || b.misses - a.misses || b.lastMiss.at - a.lastMiss.at)
    .slice(0, max);
}

/** 답을 매긴 뒤의 새 상태. knew=true 면 상자 한 칸 위(다음 볼 날이 멀어진다), false 면 0(오늘 다시). */
export function review(state, card, knew, now = Date.now()) {
  const prev = state && state[card.id];
  const fresh = !prev || (card.lastMiss && card.lastMiss.at > prev.at); // 복습한 뒤 또 놓쳤으면 처음부터
  const box = knew ? Math.min((fresh ? 0 : prev.box) + 1, INTERVALS.length - 1) : 0;
  // 아직 볼 날이 안 된 카드를 "모든 카드 다시 보기"로 또 넘긴 것은 간격을 늘리지 않는다 — 하루에 다섯 바퀴 돌면 모두 30일 뒤로 갔다.
  if (knew && !fresh && now < prev.due) return { ...state };
  // 간격은 날짜로 센다 — 누른 시각 + 24시간이면 다음 날 조금 일찍 왔을 때 카드가 안 나왔다.
  return { ...(state || {}), [card.id]: { box, at: now, due: box ? addDays(now, INTERVALS[box]) : now } };
}

/** 다음에 볼 때를 사람 말로. */
export function nextText(card, state, now = Date.now()) {
  if (card.fixed) return "최근 면담에서 챙김";
  const s = state && state[card.id];
  if (isDue(card, state, now)) return s ? "오늘 다시" : "아직 안 봄";
  const days = Math.round((dayStart(s.due) - dayStart(now)) / DAY);
  return days <= 1 ? "내일" : `${days}일 뒤`;
}

const fmtDate = (ms) => {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};
const MARK_CLASS = { O: "mk-o", "△": "mk-p", X: "mk-x" };
const markChip = (m) => `<span class="mk ${MARK_CLASS[m] || ""}">${esc(m)}</span>`;

/** 앞면. */
export function frontHtml(card) {
  const bad = card.topic === BAD_NEWS;
  const ask = ((bad && BAD_NEWS_ASK[card.key]) || ASK[card.key] || "이 항목에서 무엇을 해야 할까요?").replace("{t}", card.topic || "");
  const scope = card.topic ? esc(card.topic) : "모든 주제 공통";
  const recent = card.recent.length > 1 ? `최근 ${card.recent.length}번 중 ${card.recent.filter((m) => m !== "O").length}번 놓침` : `${fmtDate(card.lastMiss.at)} 면담에서 놓침`;
  return (
    `<div class="fc-meta"><span class="fc-scope">${scope}</span>${markChip(card.lastMiss.mark)}<span class="hint">${esc(recent)}</span></div>` +
    `<div class="fc-item">${esc(cardLabel(card))}</div>` +
    `<p class="fc-ask">${esc(ask)}</p>`
  );
}

/** 공부 자료 채점표 markdown 에서 "### A. …" 같은 소제목 아래 줄을 꺼낸다. */
export function checklistSection(md, letters) {
  const out = [];
  let on = false;
  for (const line of String(md || "").split("\n")) {
    const h = /^#{2,4}\s*(.+)$/.exec(line);
    if (h) {
      on = letters.some((l) => new RegExp(`^${l}\\.`).test(h[1].trim()));
      if (on) out.push({ head: h[1].trim(), items: [] });
      continue;
    }
    if (on && /^\s*-\s+/.test(line)) out[out.length - 1].items.push(line.replace(/^\s*-\s+/, "").trim());
    else if (on && /^\s{2,}\S/.test(line) && out[out.length - 1].items.length) {
      const items = out[out.length - 1].items;
      items[items.length - 1] += " " + line.trim();
    }
  }
  return out;
}

/**
 * 뒷면. data 는 study.js 가 모아 넘긴다(없는 것은 빼고 그린다):
 *   study  — 그 주제의 공부 자료(study/*.json): guide.script·guide.summary·guide.pitfalls·checklist
 *   exams  — 그 주제의 진찰 방법 카드들(study/exams.json)
 *   reason — 지난번 채점문의 그 항목 근거, coach — 그 채점문의 임상추론 코칭 [{label, text}]
 *   loading — 채점문을 아직 받는 중
 */
export function backHtml(card, data = {}) {
  const parts = [];
  const lm = card.lastMiss;
  const where = card.topic ? fmtDate(lm.at) : `${fmtDate(lm.at)} ${lm.topic}`;
  if (data.reason) parts.push(`<div class="fc-why"><span class="tag">지난번 채점 (${esc(where)})</span> ${markChip(lm.mark)} ${esc(data.reason)}</div>`);
  else if (data.loading) parts.push(`<p class="hint fc-why">지난번 채점 근거를 불러오는 중…</p>`);
  // 그 면담에 적어 둔 내 메모(myMemo.js)
  if (lm.memo) parts.push(`<div class="fc-memo"><span class="tag">내 메모 (${esc(where)})</span> ${esc(lm.memo).replace(/\n/g, "<br>")}</div>`);

  const guide = data.study && data.study.guide;
  const bad = card.topic === BAD_NEWS;
  // 1) 주제 가이드의 질문 — 무엇을 물어야 했는지
  const cats = !bad && GUIDE_CATS[card.key];
  if (cats && guide && Array.isArray(guide.script)) {
    const blocks = guide.script.filter((s) => cats.includes(s.cat) && (s.qs || []).length);
    for (const b of blocks) {
      const qs = b.qs
        .map((q) => `<li><span class="fc-q">${esc(q.q)}</span>${q.hint ? `<span class="fc-hint">${esc(q.hint)}</span>` : ""}</li>`)
        .join("");
      parts.push(`<div class="fc-sec"><h4>${esc(b.title)}</h4>${b.note ? `<p class="hint">${esc(b.note)}</p>` : ""}<ul class="fc-qs">${qs}</ul></div>`);
    }
  }
  if (card.key === "redflag" && !bad && guide?.summary?.emergency?.length) {
    parts.push(`<div class="fc-sec"><h4>놓치면 안 되는 진단</h4><ul>${guide.summary.emergency.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`);
  }
  if (card.key === "safety" && !bad && guide?.pitfalls?.length) {
    parts.push(`<div class="fc-sec"><h4>놓치기 쉬운 것</h4><ul>${guide.pitfalls.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`);
  }
  // 나쁜 소식 전하기 — 가이드 대신 그 칸의 세부 채점 기준
  if (bad && BAD_NEWS_SECTIONS[card.key] && data.study?.checklist) {
    for (const s of checklistSection(data.study.checklist, BAD_NEWS_SECTIONS[card.key])) {
      parts.push(`<div class="fc-sec"><h4>${esc(s.head)}</h4><ul>${s.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`);
    }
  }
  // 2) 진찰 — 그 주제의 진찰 방법(말할 문장·순서·놓치기 쉬운 것)
  if (card.key === "pe1" && data.exams?.length) {
    for (const e of data.exams) {
      const say = (e.say || []).map((x) => `<div class="fc-say">“${esc(x)}”</div>`).join("");
      const steps = (e.steps || []).map((s) => esc(s.title)).join(" → ");
      const tips = (e.tips || []).map((x) => `<li>${esc(x)}</li>`).join("");
      parts.push(`<div class="fc-sec"><h4>${esc(e.name)}</h4>${say}${steps ? `<p class="fc-steps">${steps}</p>` : ""}${tips ? `<ul>${tips}</ul>` : ""}</div>`);
    }
  }
  // 3) 채점 기준 — 주제 가이드가 없을 때도 늘 보인다
  const crit = (bad && BAD_NEWS_CRITERIA[card.key]) || (!bad || !BAD_NEWS_SECTIONS[card.key] ? CRITERIA[card.key] : null);
  if (crit) parts.push(`<div class="fc-sec fc-crit"><h4>채점 기준</h4><ul>${crit.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`);
  // 4) 그 면담의 임상추론 코칭 가운데 이 칸과 이어지는 것
  const coach = (data.coach || []).filter((r) => (COACH_FOR[card.key] || []).includes(r.label));
  if (coach.length) {
    parts.push(
      `<div class="fc-coach"><span class="tag">임상추론 코칭 (${esc(where)})</span>` +
        coach.map((r) => `<div><b>${esc(r.label)}</b> ${esc(r.text)}</div>`).join("") +
        `</div>`
    );
  }
  return parts.join("");
}
