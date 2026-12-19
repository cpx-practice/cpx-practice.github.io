// 2026-12-19: "내가 한 말" 인용을 누르면 대화 그 줄로(evidence at · talkHtml), 다음 면담 목표 하나(goal.js).  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { itemEvidence } = await import("../docs/evidence.js");
const { talkHtml, saidHtml, evalCardHtml, recordCardHtml } = await import("../docs/evalView.js");
const { parseTranscript, buildTranscript } = await import("../docs/evalRecord.js");
const { scoreRecord } = await import("../docs/scoring.js");
const G = await import("../docs/goal.js");

const u = (text) => ({ role: "user", text });
const a = (text) => ({ role: "assistant", text });
const talk = [
  u("안녕하세요. 저는 의사 김민수입니다. 성함이 어떻게 되세요?"),
  a("박영희입니다."),
  u("가장 걱정되시는 게 뭐예요?"),
  a("맹장일까 봐요."),
  u("드시는 약이나 앓는 병 있으세요?"),
  a("없어요."),
  u("진찰"),
  a("(오른쪽 아랫배 압통)"),
  u("배를 눌러 보겠습니다."),
  a("(압통 있음)"),
];

test("인용마다 대화 자리(at)가 붙고, 그 자리는 실제로 그 말을 한 학생 턴이다", () => {
  const ev = itemEvidence([...talk, u("평가"), a("채점")]);
  for (const [k, e] of Object.entries(ev)) {
    assert.equal((e.at || []).length, e.quotes.length, k);
    (e.at || []).forEach((h, i) => {
      assert.equal(talk[h].role, "user", k);
      const head = e.quotes[i].replace(/^…/, "").slice(0, 8);
      assert.ok(talk[h].text.includes(head), `${k}: ${e.quotes[i]} ↔ ${talk[h].text}`);
    });
  }
  assert.equal(ev.ice.at[0], 2);
  assert.equal(ev.pmh.at[0], 4);
});

test("talkHtml 은 자리마다 data-line, 기록 전사는 raw 그대로(환자:·진찰:)", () => {
  const h = talkHtml(talk);
  assert.match(h, /data-line="0"[^>]*>의사: 안녕하세요/);
  assert.match(h, /data-line="9"/);
  const back = parseTranscript(buildTranscript(talk));
  const h2 = talkHtml(back);
  assert.match(h2, /환자: 박영희입니다/);
  // 되살린 대화로 찾은 인용 자리도 그 전사 줄을 가리킨다
  const ev = itemEvidence(back);
  assert.match(h2, new RegExp(`data-line="${ev.pmh.at[0]}"[^>]*>의사: 드시는 약`));
});

test("면담 중 대화의 서명용 raw 는 전사 줄로 쓰지 않는다(환자: 를 붙인다)", () => {
  const h = talkHtml([u("어디가 아프세요?"), { role: "assistant", text: "배가 아파요.", raw: "배가 아파요.", sig: "x" }]);
  assert.match(h, /data-line="1"[^>]*>환자: 배가 아파요/);
});

test("인용 단추는 jump 일 때만", () => {
  const ev = { quotes: ["걱정되시는 게 뭐예요?"], at: [2] };
  assert.doesNotMatch(saidHtml(ev, "O"), /data-turn/);
  assert.match(saidHtml(ev, "O", true), /<button[^>]*data-turn="2"/);
  assert.doesNotMatch(saidHtml({ quotes: ["x"] }, "O", true), /data-turn/); // 자리 없는 인용은 글자 그대로
});

const MARKS = { intro: "O", hpi: "△", ice: "X", redflag: "X", pmh: "△", safety: "X", consent: "O", vitals: "O", pe1: "O", pe2: "O", rapport: "O", order: "O", empathy: "X", summary: "X", language: "O", closing: "O" };
const scored = scoreRecord({ topic: "복통", marks: MARKS });

test("결과 창: 대화 다시 보기 + 인용 단추, 기록 카드는 카드 안 대화 없이 단추만", () => {
  const ev = itemEvidence(talk);
  const card = evalCardHtml({ record: { total: scored.total, grade: scored.grade }, mdText: "", topic: "복통", scored, nextHtml: "", records: null, canStudy: false, evidence: ev, talk, talkInCard: true });
  assert.match(card, /<details class="iv-talk">/);
  assert.match(card, /data-turn="2"/);
  const rec = recordCardHtml({ r: { topic: "복통", marks: MARKS }, evalText: "", talk: parseTranscript(buildTranscript(talk)) });
  assert.doesNotMatch(rec, /iv-talk"/);
  assert.match(rec, /data-turn=/);
  const none = recordCardHtml({ r: { topic: "복통", marks: MARKS }, evalText: "" });
  assert.doesNotMatch(none, /data-turn=|iv-said-tip/);
});

test("목표 후보는 깎인 항목만, 많이 깎인 것부터 6개까지", () => {
  const c = G.goalChoices(scored);
  assert.ok(c.length > 0 && c.length <= 6);
  assert.ok(c.every((x) => x.mark === "X" || x.mark === "△"));
  for (let i = 1; i < c.length; i++) assert.ok(c[i - 1].lost >= c[i].lost);
  assert.deepEqual(G.goalChoices(scoreRecord({ topic: "복통", marks: Object.fromEntries(Object.keys(MARKS).map((k) => [k, "O"])) })), []);
  const html = G.goalPickerHtml(c, { key: c[0].key });
  assert.match(html, new RegExp(`data-goal="${c[0].key}"[^>]*aria-pressed="true"`));
});

test("목표 저장·읽기·만료, 결과 판정", () => {
  const mem = new Map();
  const st = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const now = 1_800_000_000_000;
  G.saveGoal(st, "u1", { key: "safety", label: "Safety Netting", mark: "X", setAt: now });
  assert.equal(G.loadGoal(st, "u1", now + 1000).key, "safety");
  assert.equal(G.loadGoal(st, "u2", now), null); // 계정마다 따로
  assert.equal(G.loadGoal(st, "u1", now + 15 * 24 * 3600 * 1000), null); // 두 주 지나면 잊는다
  st.setItem("cpx.goal.v1.u1", "{깨짐");
  assert.equal(G.loadGoal(st, "u1", now), null);
  G.saveGoal(st, "u1", null);
  assert.equal(mem.size, 0);

  const goal = { key: "safety", label: "Safety Netting", mark: "X" };
  const met = G.goalOutcome(goal, scoreRecord({ topic: "복통", marks: { ...MARKS, safety: "O" } }));
  assert.equal(met.met, true);
  assert.match(G.goalResultHtml(met), /달성/);
  const part = G.goalOutcome(goal, scoreRecord({ topic: "복통", marks: { ...MARKS, safety: "△" } }));
  assert.equal(part.better, true);
  assert.match(G.goalResultHtml(part), /조금 나아짐/);
  assert.match(G.goalResultHtml(G.goalOutcome(goal, scored)), /아직/);
  // 진찰 없는 주제에서 진찰 목표 → 말할 수 없음
  assert.equal(G.goalOutcome({ key: "nope", label: "x" }, scored), null);
  assert.equal(G.goalResultHtml(null), "");
});
