// 2026-12-19: 연습 모드 힌트(hint.js), 시험일까지 연습 계획(examPlan.js), 항목별 추이(trend.js).  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { interviewHint, hintText, NO_SYSTEMIC } = await import("../docs/hint.js");
const { readFileSync } = await import("node:fs");
const P = await import("../docs/examPlan.js");
const { itemTrend, itemTrendHtml } = await import("../docs/trend.js");

const u = (text) => ({ role: "user", text });
const a = (text) => ({ role: "assistant", text });

test("힌트: 시작 전엔 도입·열린 질문, 최대 3개, 구체 질문·진단은 말하지 않는다", () => {
  const h = interviewHint([]);
  assert.equal(h.items.length, 3);
  assert.match(h.items[0], /자기소개/);
  assert.match(h.items[1], /열린 질문/);
  assert.match(hintText(h), /^💡 아직 다루지 않은 부분/);
});

test("힌트: 물은 것은 빠지고 다음 영역이 나온다", () => {
  const hist = [
    u("안녕하세요, 저는 의사 김민수입니다. 성함과 나이가 어떻게 되세요?"), a("박영희, 45세예요."),
    u("어디가 불편해서 오셨어요?"), a("배가 아파요."),
    u("언제부터 아프셨어요?"), a("어제부터요."),
    u("어디가 아프세요?"), a("오른쪽 아래요."),
    u("어떻게 아프세요?"), a("콕콕 쑤셔요."),
    u("얼마나 아프세요?"), a("7점이요."),
    u("열이나 구토는 없으세요?"), a("토했어요."),
    u("체중 변화는 없으세요?"), a("없어요."),
  ];
  const h = interviewHint(hist, { redFlagQs: ["구토", "열", "혈변", "체중 감소"] });
  assert.ok(!h.items.some((x) => /자기소개|열린 질문|현병력|위험 신호|전신 증상/.test(x)), h.items.join(" / "));
  assert.match(h.items[0], /과거력 등/);
  assert.match(h.items[1], /ICE/);
});

test("힌트: 진찰 뒤에는 결과·계획·안전망·마무리", () => {
  const hist = [u("안녕하세요"), a("네"), u("진찰"), a("(눕습니다)"), u("배를 눌러 보겠습니다."), a("(압통)")];
  const h = interviewHint(hist);
  assert.deepEqual(h.items, ["진찰 결과 알려 주기", "추정 진단과 검사·치료 계획 설명", "악화 시 대처·다시 올 때 안내"]);
  const all = [...hist, u("진찰해 보니 오른쪽 아랫배가 아프십니다. 맹장염이 의심되어 피검사를 하겠습니다. 심해지면 바로 응급실로 오세요. 궁금한 점 있으세요?"), a("없어요"), u("감사합니다. 조심히 가세요.")];
  assert.equal(interviewHint(all).done, true);
  assert.match(hintText(interviewHint(all)), /평가/);
});

test("힌트: 진찰 없는 주제는 진찰로 넘어가라 하지 않고, 나쁜 소식은 SPIKES 쪽", () => {
  const h = interviewHint([u("안녕하세요, 저는 의사 김민수입니다. 성함이 어떻게 되세요? 어디가 불편해서 오셨어요?")], { noPE: true });
  assert.ok(!h.items.some((x) => /진찰/.test(x)));
  const b = interviewHint([u("안녕하세요, 성함과 생년월일 말씀해 주시겠어요?")], { badNews: true });
  assert.match(b.items[0], /알고 계신 것/);
});

test("시험일 계획: 남은 날로 하루 몇 주제, 오늘 주제는 안 해 본 것 먼저", () => {
  const topics = ["복통", "두통", "기침", "발열", "어지럼"].map((name) => ({ name }));
  const stats = new Map([["복통", { count: 2, last: 60 }], ["두통", { count: 1, last: 90 }]]);
  const today = new Date(2026, 11, 19, 15, 0);
  const plan = P.examPlan({ examDate: "2026-12-21", today, topics, stats });
  assert.equal(plan.daysLeft, 2);
  assert.equal(plan.untried, 3);
  assert.equal(plan.weak, 1);
  assert.equal(plan.perDay, 2); // 4개 ÷ 2일
  assert.equal(plan.today.length, 2);
  assert.ok(plan.today.every((t) => t.why === "new"));
  const html = P.examPlanHtml(plan, "2026-12-21", { canIv: true });
  assert.match(html, /D-2/);
  assert.match(html, /data-act="start"/);
  // 같은 날엔 같은 주제
  assert.deepEqual(P.examPlan({ examDate: "2026-12-21", today: new Date(2026, 11, 19, 23, 0), topics, stats }).today, plan.today);
  // 지난 날짜·날짜 없음
  assert.match(P.examPlanHtml(P.examPlan({ examDate: "2026-12-01", today, topics, stats }), "2026-12-01"), /지났습니다/);
  assert.equal(P.examPlan({ examDate: "", today, topics, stats }), null);
  assert.match(P.examPlanHtml(null, ""), /type="date"/);
});

test("시험일 저장: 형식이 맞는 날짜만, 계정마다", () => {
  const mem = new Map();
  const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  P.saveExamDate(st, "u1", "2027-01-20");
  assert.equal(P.loadExamDate(st, "u1"), "2027-01-20");
  assert.equal(P.loadExamDate(st, "u2"), "");
  P.saveExamDate(st, "u1", "내일");
  assert.equal(P.loadExamDate(st, "u1"), "");
});

test("항목별 추이: 최근 5회 대 그 전 5회, 낮은 것부터", () => {
  const rec = (m) => ({ marks: m });
  const rows = [
    ...Array.from({ length: 5 }, () => rec({ ice: "O", safety: "X", intro: "O" })),
    ...Array.from({ length: 5 }, () => rec({ ice: "X", safety: "△", intro: "O" })),
    { totalScore: 50 }, // 항목 표시 없는 옛 기록은 세지 않는다
  ];
  const t = itemTrend(rows);
  assert.equal(t[0].key, "safety");
  assert.equal(t[0].recent, 0);
  assert.equal(Math.round(t[0].delta * 100), -50);
  const ice = t.find((x) => x.key === "ice");
  assert.equal(ice.delta, 1);
  const html = itemTrendHtml(t);
  assert.match(html, /▲ 100/);
  assert.match(html, /▼ 50/);
  assert.match(itemTrendHtml(itemTrend([rec({ ice: "O" })])), /두 번 이상/);
});

test("힌트의 전신 증상 예외 주제는 scoring.js NO_SYSTEMIC_TOPICS 와 같다", () => {
  const src = readFileSync(new URL("../docs/scoring.js", import.meta.url), "utf8");
  const body = src.match(/const NO_SYSTEMIC_TOPICS = new Set\(\[([\s\S]*?)\]\);/)[1].replace(/\/\/.*$/gm, "");
  const names = [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual([...NO_SYSTEMIC].sort(), names);
  const h = interviewHint([u("안녕하세요, 저는 의사 김민수입니다. 성함이 어떻게 되세요? 어떻게 오셨어요?")], { topic: "자살" });
  assert.ok(!h.items.some((x) => /전신 증상/.test(x)));
});

test("코칭 '놓친 단서': 칸을 읽고, 인용한 환자 말을 대화 줄과 잇고 🚩", async () => {
  const { splitCoaching, coachingHtml, missedCueTurn } = await import("../docs/coaching.js");
  const { evalCardHtml, talkHtml } = await import("../docs/evalView.js");
  const { scoreRecord } = await import("../docs/scoring.js");
  const md = [
    "4. 임상추론 코칭",
    "감별진단: 충수염. 게실염과의 감별은 다루지 않았다.",
    "검사: 복부 CT 도 필요하다.",
    "처치·설명: 금식과 입원 설명이 빠졌다.",
    '놓친 단서: 환자가 "요즘 회사 일 때문에 잠을 잘 못 자요"라고 했는데 이어 묻지 않았다 — "잠은 어떻게 못 주무세요?"처럼 이어 물었으면 됐다.',
    '다음엔: "열이 나지는 않으셨어요?" — 감별에 필요하다.',
  ].join("\n");
  const { rows } = splitCoaching(md);
  assert.deepEqual(rows.map((r) => r.label), ["감별진단", "검사", "처치·설명", "놓친 단서", "다음엔"]);
  const talk = [u("어디가 아프세요?"), a("배가 아파요. 요즘 회사 일 때문에 잠을 잘 못 자요."), u("언제부터요?"), a("어제부터요.")];
  assert.equal(missedCueTurn(rows, talk), 1);
  const html = coachingHtml(rows, { talk });
  assert.match(html, /iv-coach-row cue/);
  assert.match(html, /<button[^>]*data-turn="1"[^>]*>“?"?요즘 회사 일 때문에/);
  assert.doesNotMatch(coachingHtml(rows), /data-turn/); // 대화가 없으면 글자 그대로
  assert.equal(missedCueTurn(rows, [u("x"), a("다른 말")]), null); // 대화에 없는 인용은 잇지 않는다
  assert.match(talkHtml(talk, { flagTurn: 1 }), /data-line="1"><span class="iv-flag"/);
  const MARKS = { intro: "O", hpi: "O", ice: "O", redflag: "O", pmh: "O", safety: "O", consent: "O", vitals: "O", pe1: "O", pe2: "O", rapport: "O", order: "O", empathy: "O", summary: "O", language: "O", closing: "O" };
  const scored = scoreRecord({ topic: "복통", marks: MARKS });
  const card = evalCardHtml({ record: { total: scored.total }, mdText: md, topic: "복통", scored, nextHtml: "", records: null, canStudy: false, evidence: {}, talk, talkInCard: true });
  assert.match(card, /iv-talk-line them flag/);
  assert.match(card, /iv-coach-row cue/);
  // "없음" 이면 표시만
  const none = splitCoaching("임상추론 코칭\n감별진단: a\n놓친 단서: 없음 — 환자가 꺼낸 말을 잘 이어 물었다").rows;
  assert.equal(missedCueTurn(none, talk), null);
});
