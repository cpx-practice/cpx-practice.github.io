// 2026-12-22 적대적 검증에서 고친 것 — 코칭 칸 지우기 오판, 지어낸 놓친 단서, 목표·추이의 나쁜 소식 섞임, 힌트와 채점 어긋남.
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { dropFakeClaims, dropFakeCue, weakItems, auditMarks, SECTIONS } = await import("../docs/scoring.js");
const { missedCueTurn, splitCoaching } = await import("../docs/coaching.js");
const { goalOutcome, goalCarryHtml } = await import("../docs/goal.js");
const { interviewHint } = await import("../docs/hint.js");
const { itemTrend } = await import("../docs/trend.js");
const { buildResumeState } = await import("../docs/ivResume.js");

const u = (text) => ({ role: "user", text });
const a = (text) => ({ role: "assistant", text });
const hist = [u("안녕하세요. 검사하겠습니다."), a("네, 요즘 회사 일이 많아요.")];

test("처치·설명: 가정·의무·누락을 말한 지적은 지어낸 칭찬이 아니다", () => {
  for (const s of [
    "금식을 설명했으면 더 좋았을 것이다.", "금식을 안내했다면 완벽했다.", "금식을 설명했더라면 좋았다.", "금식을 안내한 적이 없다.",
    "금식을 설명하는 과정이 빠졌다.", "금식을 안내하는 말이 없었다.", "금식을 안내하지는 않았다.", "금식을 설명하는 것도 필요했다.",
    // 실면담 두 줄(2026-12-19 천공, 2026-12-22 피로) — 칸이 통째로 또는 절반이 빠졌다
    "금식, 수액 치료, 응급 수술 가능성을 설명하고 즉시 입원 및 수술 평가를 진행해야 한다.",
    "우울증의 가능성을 설명하고, 필요시 정신건강의학과 연계 및 생활 습관 교정을 안내해야 한다.",
  ]) assert.equal(dropFakeClaims(`처치·설명: ${s}`, hist), `처치·설명: ${s}`);
});

test("처치·설명: 지어낸 칭찬은 여전히 뺀다", () => {
  for (const s of ["금식을 설명하는 것이 매우 적절했다.", "금식을 안내하도록 하여 훌륭했다.", "금식을 안내하고 수술 필요성을 충분히 설명했다.", "금식을 설명했고 재방문도 말해야 한다.", "금식을 안내하면서 동의를 구했다."])
    assert.equal(dropFakeClaims(`처치·설명: ${s}`, hist), "", s);
});

test("놓친 단서: 환자가 하지 않은 말을 인용하면 칸을 빼고, 한 말·풀어 쓴 말·없음은 둔다", () => {
  const h = [...hist, u("환자: 큰 병일까 봐 걱정돼요. 의사: 네")];
  assert.equal(dropFakeCue('놓친 단서: 환자가 "큰 병일까 봐 걱정돼요"라고 했는데 넘어갔다 — "어떤 병이 걱정되세요?"처럼 이어 물었으면 됐다.\n다음엔: x', h), "다음엔: x");
  assert.equal(dropFakeCue('놓친 단서: 환자가 "어머니가 대장암이에요"라고 했는데 이어 묻지 않았다.', h), "");
  for (const l of [
    '놓친 단서: 환자가 "요즘 회사 일이 많아요"라고 했는데 넘어갔다 — "어떤 일이세요?"라고 이어 물었으면 됐다.',
    '놓친 단서: 회사 일을 넘어갔다 — "어떤 일이 힘드세요?"처럼 물었으면 됐다.',
    "놓친 단서: 없음 — 환자가 꺼낸 말을 잘 이어 물었다",
  ]) assert.equal(dropFakeCue(l, h), l);
  const { rows } = splitCoaching("임상추론 코칭\n놓친 단서: 환자가 '요즘 회사 일이 많아요'라고 했다.");
  assert.equal(missedCueTurn(rows, h), 1); // 작은따옴표 인용도 대화 줄로
});

test("목표: 나쁜 소식의 같은 이름 칸으로 달성을 재지 않고, 잴 수 없으면 넘긴다", () => {
  const scored = { rows: [{ key: "pmh", mark: "O" }, { key: "pe1", mark: "N" }] };
  const g = { key: "pmh", label: "과거력·약물력·가족력·사회력", mark: "X" };
  assert.equal(goalOutcome(g, scored).met, true);
  assert.equal(goalOutcome(g, scored, { badNews: true }), null);
  assert.equal(goalOutcome({ key: "pmh", label: "시나리오별 핵심 내용", mark: "X" }, scored), null);
  assert.equal(goalOutcome({ key: "pmh", label: "시나리오별 핵심 내용", mark: "X" }, scored, { badNews: true }).met, true);
  assert.match(goalCarryHtml({ label: "<b>" }), /&lt;b&gt;.*다음 면담으로/);
  assert.equal(goalCarryHtml(null), "");
});

test("추이·자주 깎이는 항목: 나쁜 소식의 SPIKES 칸은 병력 칸에 섞지 않는다", () => {
  const bad = { topic: "나쁜 소식 전하기", marks: { pmh: "X", ice: "X" } };
  const ok = { topic: "두통", marks: { pmh: "O", ice: "O" } };
  const t = Object.fromEntries(itemTrend([bad, ok, ok]).map((x) => [x.key, x]));
  assert.equal(t.pmh.recent, 1);
  assert.equal(t.ice.nRecent, 3); // ICE 는 공통 칸이라 함께 센다
  assert.ok(!weakItems([bad, bad, bad, ok, ok, ok]).some((x) => x.key === "pmh"));
});

test("힌트: 채점이 보는 활력징후·받을 수 있는지 확인도 짚고, 다 했다고 하면 채점에서도 안 깎인다", () => {
  const vitals = { sbp: 184, dbp: 98, hr: 77, rr: 22, temp: 36.8, spo2: 98 };
  const base = [u("진찰"), a("(진찰)"), u("목을 숙여 보겠습니다. 괜찮으세요? (경부 강직 진찰)"), a("(경부 강직은 없습니다.)"), u("진찰해 보니 이상은 없습니다. CT 검사를 하겠습니다. 심해지면 응급실로 오세요. 궁금한 점 있으세요?"), a("아뇨")];
  const bye = u("감사합니다. 안녕히 가세요.");
  const h = interviewHint([...base, bye], { vitals, age: 51 });
  assert.deepEqual(h.items, ["검사·치료를 지금 받을 수 있는지 확인", "지시문 활력징후 다시 보고 짚어 주기"]);
  const full = [...base, u("혈압도 높으세요. 오늘 검사 받으실 수 있으세요?"), a("네"), bye];
  assert.equal(interviewHint(full, { vitals, age: 51 }).done, true);
  const rec = { topic: "두통", marks: Object.fromEntries(SECTIONS.flatMap((s) => s.items).map(([k]) => [k, "O"])) };
  assert.ok(!auditMarks(rec, full, { vitals, age: 51 }).some((c) => c.key === "vitals" || c.key === "safety"));
});

test("이어하기: 힌트 본 횟수도 남는다", () => {
  assert.equal(buildResumeState({ uid: "u", aiSessionId: "s", history: [], hints: 2 }).hints, 2);
  assert.equal(buildResumeState({ uid: "u", aiSessionId: "s", history: [] }).hints, 0);
});
