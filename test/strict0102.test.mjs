// 2027-01-02 채점 비교 — 적힌 기준보다 후하거나 박하던 세 곳(사용자 결정)
import { test } from "node:test";
import assert from "node:assert/strict";
import { auditMarks } from "../docs/scoring.js";

const KEYS = ["intro", "hpi", "ice", "redflag", "pmh", "safety", "consent", "vitals", "pe1", "pe2", "rapport", "order", "empathy", "summary", "language", "closing"];
const rec = (m = {}, extra = {}) => ({ topic: "복통", missedRequired: "", marks: { ...Object.fromEntries(KEYS.map((k) => [k, "O"])), ...m }, ...extra });
const u = (text) => ({ role: "user", text });
const p = (text) => ({ role: "assistant", text });
const mark = (key, r, h, opts = {}) => { auditMarks(r, h, opts); return r.marks[key]; };
const ask = (...qs) => qs.flatMap((q) => [u(q), p("네.")]);

test("ICE: 하나만 물으면 X, 둘이면 △, 셋이면 O", () => {
  const I = "뭐 때문인 것 같으세요?", C = "제일 걱정되는 게 뭐예요?", E = "오늘 바라시는 게 있으세요?";
  for (const q of [I, C, E]) assert.equal(mark("ice", rec({ ice: "△" }), ask(q)), "X", q);
  assert.equal(mark("ice", rec(), ask(I, C)), "△");
  assert.equal(mark("ice", rec(), ask(C, E)), "△");
  assert.equal(mark("ice", rec({ ice: "△" }), ask(I, C, E)), "O");
  assert.equal(mark("ice", rec(), ask("뭐가 원인 같으세요? 걱정되는 병 있으세요?")), "△");
});
test("ICE: 걱정 질문 하나, 안심시키는 말, 치료 의견 묻기를 둘로 세지 않는다", () => {
  assert.equal(mark("ice", rec({ ice: "△" }), ask("어떤 병일까 봐 걱정되세요?")), "X");
  assert.equal(mark("ice", rec({ ice: "△" }), ask("무슨 병일까 생각해 보신 거 있어요?", "크게 걱정 안 하셔도 돼요.")), "X");
  assert.equal(mark("ice", rec(), ask("큰 병일까 봐 걱정되셨어요?", "다른 약으로 바꿔볼 수 있는데 어떻게 생각하세요?")), "X");
  assert.equal(mark("ice", rec(), ask("어떤 병일 것 같으세요?", "뭐가 걱정되세요?")), "△");
});
test("ICE: 두 가지만 보는 성폭력은 하나를 물으면 △", () => {
  assert.equal(mark("ice", rec({}, { topic: "성폭력" }), ask("제일 걱정되는 게 뭐예요?")), "△");
});

const exam = [u("배 좀 눌러봐도 될까요?"), p("네."), u("(복부 촉진)"), p("(복부 촉진: 압통 있음)")];
const end = (...t) => [...exam, ...ask(...t, "일주일 뒤에 오세요. 안녕히 가세요")];
const need = { missedRequired: "흉부 X-ray, 혈액검사" };
test("안전망: 필요한 검사를 하나도 계획하지 않으면 X", () => {
  for (const t of ["해열제 드릴게요. 사진이나 피검사는 안 하셔도 돼요", "위장약 드릴게요. 검사는 안 해도 돼요", "약 드릴게요. 푹 쉬세요", "머리 사진은 안 찍어도 되겠어요", "내시경은 전에 해보셨어요?"])
    assert.equal(mark("safety", rec({ safety: "△" }, need), end(t)), "X", t);
});
test("안전망: 검사를 하나라도 계획했거나 필요한 검사가 없으면 X 로 내리지 않는다", () => {
  for (const t of ["가슴 사진 찍어볼게요", "피 좀 뽑을게요", "임신 검사는 집에서 한번 해보세요", "CT는 안 찍어도 되고 피검사만 할게요", "혈당 재볼게요"])
    assert.equal(mark("safety", rec({ safety: "△" }, need), end(t)), "△", t);
  assert.equal(mark("safety", rec({ safety: "△" }), end("감기예요. 검사는 안 하셔도 돼요")), "△");
  assert.equal(mark("safety", rec({ safety: "△" }, { missedRequired: "가족력 질문 누락" }), end("검사는 안 하셔도 돼요")), "△");
});

const belly = [u("배 좀 봐도 될까요? 아프면 말씀하세요"), p("네."), u("배에 청진기 먼저 댈게요"), p("(복부 청진: 장음 정상)"), u("아픈 데 반대쪽부터 눌러볼게요"), p("(복부 촉진: 압통 있음)")];
const why = (t) => ({ text: `9. 핵심 진찰 수기 1: X (${t})` });
test("복부 진찰: 청진·촉진을 하고 시진·타진만 빠졌으면 △", () => {
  assert.equal(mark("pe1", rec({ pe1: "X" }), belly, why("복부 진찰에서 시진·타진이 누락되고 청진 후 바로 촉진함")), "△");
  assert.equal(mark("pe1", rec({ pe1: "X" }), belly, { text: "- 핵심 진찰 수기 1(pe1): X — 복부 시진과 타진을 하지 않았다." }), "△");
});
test("복부 진찰: 다른 까닭의 X 는 그대로 둔다", () => {
  assert.equal(mark("pe1", rec({ pe1: "X" }), belly, why("기립 혈압을 재지 않음")), "X");
  assert.equal(mark("pe1", rec({ pe1: "X" }), belly, why("복부 시진·타진과 직장 진찰 누락")), "X");
  assert.equal(mark("pe1", rec({ pe1: "X" }), belly), "X");
  assert.equal(mark("pe2", rec({ pe2: "X" }), belly, why("복부 시진·타진 누락")), "X");
  const pressFirst = [belly[0], belly[1], belly[4], belly[5], belly[2], belly[3]].map((m, i) => (i === 2 ? u("배 눌러볼게요") : m));
  assert.equal(mark("pe1", rec({ pe1: "X" }), pressFirst, why("복부 시진·타진 누락")), "X");
});
