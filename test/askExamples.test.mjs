// 놓친 항목 아래 "이렇게 물어보세요"(askExamples.js, 2026-12-22).  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// markdown.js 의 escapeHtml 은 document 로 이스케이프한다 — 노드에서는 같은 결과를 내는 작은 흉내로 대신한다.
globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { askExamples, askHtml, alreadyAsked, fitsPatient, MAX_ASKS } = await import("../docs/askExamples.js");
const { evalCardHtml, recordCardHtml } = await import("../docs/evalView.js");
const { scoreRecord, BAD_NEWS } = await import("../docs/scoring.js");

const dir = new URL("../docs/study/", import.meta.url);
const topics = JSON.parse(readFileSync(new URL("index.json", dir))).topics;
const load = (name) => JSON.parse(readFileSync(new URL(`${topics.find((t) => t.name === name).key}.json`, dir)));
const KEYS = "intro hpi ice redflag pmh safety consent summary empathy closing".split(" ");
const ALL_X = Object.fromEntries(KEYS.map((k) => [k, "X"]));
const talk = (...lines) => lines.map((text) => ({ role: "user", text }));

test("모든 주제: 오류 없이 예시가 나오고, 칸마다 세 개를 넘지 않고, 괄호 조건이 남지 않는다", () => {
  for (const t of topics) {
    const study = load(t.name);
    const out = askExamples({ study, topic: t.name, marks: ALL_X });
    for (const k of ["hpi", "redflag", "pmh", "ice"]) assert.ok(out[k]?.length, `${t.name} ${k}`);
    for (const [k, list] of Object.entries(out)) {
      assert.ok(list.length <= MAX_ASKS, `${t.name} ${k}`);
      for (const x of list) {
        assert.ok(x.q, `${t.name} ${k} 빈 질문`);
        assert.doesNotMatch(x.q, /^\s*\(/, `${t.name} ${k}`);
      }
    }
  }
});

test("O·N 칸에는 내지 않는다", () => {
  const out = askExamples({ study: load("복통"), topic: "복통", marks: { ...ALL_X, hpi: "O", redflag: "N" } });
  assert.equal(out.hpi, undefined);
  assert.equal(out.redflag, undefined);
  assert.ok(out.pmh);
});

test("이미 물은 질문은 빼고, 다른 말로 물었어도 뺀다", () => {
  assert.ok(alreadyAsked("언제부터 아프셨어요?", "며칠 되셨어요?"));
  assert.ok(alreadyAsked("체중이 줄었나요?", "몸무게는 어떠세요?"));
  assert.ok(alreadyAsked("물은 하루에 얼마나 드세요?", "물을 많이 드시나요?"));
  assert.ok(!alreadyAsked("가족 중 같은 병을 앓은 분이 있나요?", "언제부터 아프셨어요?"));
  const marks = { ...ALL_X, pmh: "△" };
  const study = load("복통");
  const before = askExamples({ study, topic: "복통", marks, history: talk("안녕하세요"), patient: { sex: "남", age: 40 } });
  const after = askExamples({ study, topic: "복통", marks, history: talk("술은 드세요? 담배는요?", "가족 중에 아픈 분 계세요?", "드시는 약 있으세요?"), patient: { sex: "남", age: 40 } });
  assert.ok(before.pmh.length);
  assert.doesNotMatch((after.pmh || []).map((x) => x.q).join(" "), /(?<!수)술|담배|가족|드시는 약/);
});

test("평가 신호와 그 뒤의 말, 환자의 말은 학생이 물은 것으로 치지 않는다", () => {
  const study = load("복통");
  const base = askExamples({ study, topic: "복통", marks: ALL_X, history: talk("안녕하세요") });
  const same = askExamples({ study, topic: "복통", marks: ALL_X, history: [...talk("안녕하세요"), { role: "model", text: study.guide.script.flatMap((s) => s.qs.map((q) => q.q)).join(" ") }, ...talk("평가", "가족은요? 술은요? 어디가 아프세요?")] });
  assert.deepEqual(same, base);
});

test("성별·나이에 맞지 않는 질문은 내지 않는다 — 지시문 나이가 \"63세\"여도", () => {
  const q = "(여성) 임신 가능성이 있나요?";
  assert.ok(fitsPatient(q, { sex: "여", age: 30 }));
  assert.ok(!fitsPatient(q, { sex: "여", age: 63 }));
  assert.ok(!fitsPatient(q, { sex: "여", age: "63세" }));
  assert.ok(!fitsPatient(q, { sex: "남", age: 30 }));
  assert.ok(!fitsPatient(q, { sex: "남", age: 30, female: true })); // 채점문에 "임신"이 있어도 성별을 알면 성별을 따른다
  assert.ok(!fitsPatient(q, {}));
  for (const t of topics) {
    if (t.name === BAD_NEWS || /월경|산전|질 분비|유방/.test(t.name)) continue; // 여성 환자만 오는 주제
    const out = askExamples({ study: load(t.name), topic: t.name, marks: ALL_X, patient: { sex: "남", age: 45 } });
    assert.doesNotMatch(["hpi", "redflag", "pmh"].flatMap((k) => (out[k] || []).map((x) => x.q)).join("\n"), /임신|월경|생리(?!식염)|폐경/, t.name);
    assert.doesNotMatch((out.safety || []).map((x) => x.why || "").join(" "), /가임기/, t.name);
  }
});

test("ICE 는 빠진 것만, 이미 말한 검사 계획·동의 확인은 다시 권하지 않는다", () => {
  const study = load("복통");
  const out = askExamples({ study, topic: "복통", marks: { ...ALL_X, ice: "△", safety: "△" }, history: talk("가장 걱정되시는 게 뭔가요?", "피검사와 CT 검사를 진행하겠습니다. 오늘 받으실 수 있으세요?") });
  assert.deepEqual(out.ice.map((x) => x.why), ["환자의 생각", "환자의 기대"]);
  assert.equal(out.safety.length, 1);
  assert.match(out.safety[0].label, /다시 와야 할 때/);
});

test("대화가 없으면(친구 연습) 일부만 받은 칸에는 내지 않는다", () => {
  const out = askExamples({ study: load("두통"), topic: "두통", marks: { ...ALL_X, hpi: "△", ice: "△" } });
  assert.equal(out.hpi, undefined);
  assert.equal(out.ice, undefined);
  assert.ok(out.redflag);
});

test("나쁜 소식 전하기는 SPIKES 칸의 말로", () => {
  const out = askExamples({ study: load(BAD_NEWS), topic: BAD_NEWS, marks: ALL_X });
  assert.deepEqual(Object.keys(out).sort(), ["hpi", "ice", "pmh", "redflag", "safety"]);
  assert.match(out.ice[0].q, /검사에 대해 어떻게 들으셨/);
  const said = (t) => (askExamples({ study: load(BAD_NEWS), topic: BAD_NEWS, marks: { hpi: "X" }, history: talk("같이 오신 분 계세요? 검사는 어떻게 들으셨어요? 결과를 자세히 듣고 싶으세요?", t) }).hpi || []).map((x) => x.q).join(" ");
  assert.match(said("안녕하세요"), /확인되었습니다/);
  assert.doesNotMatch(said("조직검사에서 위암으로 확인되었습니다."), /확인되었습니다/); // 이미 전한 소식은 다시 권하지 않는다
});

test("자료가 없거나 깨져도 빈 값", () => {
  assert.deepEqual(askExamples({ study: null, marks: ALL_X }), {});
  assert.deepEqual(askExamples({ study: { guide: {} }, marks: ALL_X }), {});
  assert.deepEqual(askExamples({ study: load("복통") }), {});
  assert.equal(askHtml(undefined, "hpi"), "");
});

test("HTML: 이스케이프하고, 말로 하는 칸은 제목이 다르다", () => {
  const h = askHtml([{ q: "<b>아프세요?", why: "a & b" }], "hpi");
  assert.match(h, /이렇게 물어보세요/);
  assert.match(h, /&lt;b&gt;아프세요/);
  assert.match(h, /a &amp; b/);
  assert.match(askHtml([{ label: "기준", q: "피" }], "safety"), /이렇게 말해 보세요/);
});

test("결과 창·기록 상세: 놓친 줄에만 붙고, 공부 자료가 없으면 예전과 같다", () => {
  const marks = { intro: "O", hpi: "△", ice: "X", redflag: "O", pmh: "O", safety: "O", vitals: "O", consent: "O", pe1: "O", pe2: "O", summary: "O", rapport: "O", empathy: "O", language: "O", order: "O", closing: "O" };
  const scored = scoreRecord({ topic: "복통", marks });
  const args = { record: { total: scored.total, grade: scored.grade }, mdText: "", topic: "복통", scored, nextHtml: "", records: null, canStudy: false, talk: talk("안녕하세요") };
  const h = evalCardHtml({ ...args, study: load("복통"), patient: { sex: "여", age: 63 } });
  assert.equal(h.match(/class="iv-ask"/g).length, 2);
  assert.doesNotMatch(evalCardHtml(args), /iv-ask/);
  const rec = recordCardHtml({ r: { topic: "복통", marks }, evalText: "", talk: talk("안녕하세요"), study: load("복통") });
  assert.equal(rec.match(/class="iv-ask"/g).length, 2);
});
