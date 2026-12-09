// 놓친 항목 복습 카드(docs/flashcards.js).  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// markdown.js 의 escapeHtml 은 DOM 을 쓴다 — 노드에서는 같은 결과를 내는 작은 대역을 둔다(coaching.test.mjs 와 같음).
globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { buildDeck, dueCards, isDue, review, nextText, frontHtml, backHtml, checklistSection, INTERVALS, BAD_NEWS } = await import("../docs/flashcards.js");

const DAY = 864e5;
const T0 = Date.parse("2026-12-01T00:00:00Z");
const rec = (id, topic, day, marks) => ({ id, topic, createdAt: T0 + day * DAY, marks });
const all = (m) => Object.fromEntries(["intro", "hpi", "ice", "redflag", "pmh", "safety", "consent", "vitals", "pe1", "pe2", "rapport", "order", "empathy", "summary", "language", "closing"].map((k) => [k, m]));

test("놓친 칸만 카드가 되고, 주제별 칸과 공통 칸이 나뉜다", () => {
  const deck = buildDeck([
    rec("a", "흉통", 1, { ...all("O"), redflag: "X", ice: "△" }),
    rec("b", "두통", 2, { ...all("O"), redflag: "△", ice: "X" }),
  ]);
  const ids = deck.map((c) => c.id).sort();
  assert.deepEqual(ids, ["가슴통증|redflag", "공통|ice", "두통|redflag"]); // 별칭(흉통)도 주제 이름으로
  const ice = deck.find((c) => c.id === "공통|ice");
  assert.equal(ice.misses, 2);
  assert.equal(ice.lastMiss.recordId, "b"); // 가장 최근에 놓친 기록
  assert.equal(ice.lastMiss.topic, "두통");
});

test("핵심 진찰 수기 1·2 는 한 장, 한 기록에서 둘 다 놓쳐도 한 번으로 센다", () => {
  const deck = buildDeck([rec("a", "복통", 1, { ...all("O"), pe1: "X", pe2: "△" })]);
  assert.equal(deck.length, 1);
  assert.equal(deck[0].id, "복통|pe1");
  assert.equal(deck[0].misses, 1);
  assert.equal(deck[0].lastMiss.mark, "X");
});

test("해당없음(N)은 놓친 것이 아니고, 나쁜 소식 전하기는 진찰 칸 카드가 없다", () => {
  const deck = buildDeck([
    rec("a", "복통", 1, { ...all("O"), pe2: "N" }),
    rec("b", BAD_NEWS, 2, { ...all("O"), consent: "X", vitals: "X", pe1: "X", hpi: "△" }),
  ]);
  assert.deepEqual(deck.map((c) => c.id), [`${BAD_NEWS}|hpi`]);
  assert.match(frontHtml(deck[0]), /준비·인식 확인과 소식 전달/);
});

test("가장 최근 면담에서 챙겼으면 오늘 볼 카드에서 빠진다", () => {
  const deck = buildDeck([rec("a", "복통", 1, { ...all("O"), pmh: "X" }), rec("b", "복통", 3, all("O"))]);
  assert.equal(deck.length, 1);
  assert.equal(deck[0].fixed, true);
  assert.equal(dueCards(deck, {}).length, 0);
  assert.equal(nextText(deck[0], {}), "최근 면담에서 챙김");
  assert.match(frontHtml(deck[0]), /최근 2번 중 1번 놓침/);
});

test("알았어요 → 1일 → 3일 간격, 다시 볼래요 → 오늘 다시, 복습 뒤 또 놓치면 바로 다시", () => {
  const [card] = buildDeck([rec("a", "복통", 1, { ...all("O"), pmh: "X" })]);
  const now = T0 + 2 * DAY;
  let st = review({}, card, true, now);
  assert.equal(st[card.id].box, 1);
  assert.equal(isDue(card, st, now + 0.5 * DAY), false);
  assert.equal(isDue(card, st, now + INTERVALS[1] * DAY), true);
  st = review(st, card, true, now + DAY);
  assert.equal(st[card.id].box, 2);
  assert.equal(nextText(card, st, now + DAY), "3일 뒤");
  st = review(st, card, false, now + 2 * DAY);
  assert.equal(st[card.id].box, 0);
  assert.equal(isDue(card, st, now + 2 * DAY), true);
  // 복습한 뒤의 면담에서 또 놓침 → 상자와 상관없이 오늘 볼 카드
  st = review(st, card, true, now + 2 * DAY);
  const [again] = buildDeck([rec("a", "복통", 1, { ...all("O"), pmh: "X" }), rec("c", "복통", 5, { ...all("O"), pmh: "△" })]);
  assert.equal(isDue(again, st, now + 3 * DAY), true);
  assert.equal(review(st, again, true, now + 3 * DAY)[again.id].box, 1); // 처음부터
});

test("오늘 볼 카드는 처음 보는 것, 많이 놓친 것 순서이고 20장까지", () => {
  const rows = [];
  for (let i = 0; i < 30; i++) rows.push(rec(`r${i}`, i % 2 ? "복통" : "두통", i, { ...all("O"), hpi: "X", redflag: i < 3 ? "X" : "O" }));
  const deck = buildDeck(rows);
  const st = review({}, deck.find((c) => c.id === "복통|hpi"), false, T0);
  const due = dueCards(deck, st, T0 + 40 * DAY);
  assert.equal(due[due.length - 1].id, "복통|hpi"); // 본 적 있는 카드는 뒤로
  assert.equal(due[0].misses >= due[1].misses, true);
  assert.equal(dueCards(deck, {}, T0, 2).length, 2);
});

test("뒷면 — 지난번 근거, 가이드 질문(위험 신호), 채점 기준, 이어지는 코칭만", () => {
  const [card] = buildDeck([rec("a", "가슴통증", 1, { ...all("O"), redflag: "X" })]);
  const study = JSON.parse(readFileSync(new URL("../docs/study/01-chest-pain.json", import.meta.url), "utf8"));
  const html = backHtml(card, {
    study,
    reason: "실신·신경 증상을 묻지 않음 <b>",
    coach: [
      { label: "감별진단", text: "대동맥박리를 지우는 질문이 필요" },
      { label: "검사", text: "심전도" },
    ],
  });
  assert.match(html, /실신·신경 증상을 묻지 않음 &lt;b&gt;/); // 이스케이프
  assert.match(html, /위험 신호·배제 질문/);
  assert.match(html, /놓치면 안 되는 진단/);
  assert.match(html, /채점 기준/);
  assert.match(html, /대동맥박리를 지우는 질문/);
  assert.doesNotMatch(html, /심전도<\/div>/); // 검사 코칭은 진찰 카드에만
});

test("진찰 카드 뒷면에는 그 주제의 진찰 방법이, 나쁜 소식 카드에는 세부 채점 기준이 나온다", () => {
  const [pe] = buildDeck([rec("a", "고혈압", 1, { ...all("O"), pe1: "X" })]);
  const exams = JSON.parse(readFileSync(new URL("../docs/study/exams.json", import.meta.url), "utf8")).exams.filter((e) => e.key === "bp");
  assert.match(backHtml(pe, { exams }), /팔 혈압 측정/);
  const [bad] = buildDeck([rec("b", BAD_NEWS, 1, { ...all("O"), redflag: "X" })]);
  const study = JSON.parse(readFileSync(new URL("../docs/study/12-breaking-bad-news.json", import.meta.url), "utf8"));
  const html = backHtml(bad, { study });
  assert.match(html, /C\. 감정 반응/);
  assert.match(html, /침묵을 견디고/);
  assert.doesNotMatch(html, /주제별 필수 위험 증상/); // 공통 Red Flag 기준은 나쁜 소식에 맞지 않는다
});

test("채점표 소제목 꺼내기 — 들여쓴 이어지는 줄은 앞 항목에 붙는다", () => {
  const md = "### C. 감정\n- 하나\n- 둘\n  이어짐\n### D. 다음\n- 셋\n## 끝\n- 넷";
  assert.deepEqual(checklistSection(md, ["C"]), [{ head: "C. 감정", items: ["하나", "둘 이어짐"] }]);
  assert.deepEqual(checklistSection(md, ["D"]).map((s) => s.items), [["셋"]]);
});

test("기록이 없거나 marks 가 없으면 빈 목록", () => {
  assert.deepEqual(buildDeck([]), []);
  assert.deepEqual(buildDeck([{ id: "x", topic: "복통" }, null]), []);
});

test("결과 창 복습하기 칸 — 놓친 항목이 있으면 복습 카드 버튼", async () => {
  const { reviewHtml } = await import("../docs/evalView.js");
  const { scoreRecord } = await import("../docs/scoring.js");
  const missed = scoreRecord({ topic: "복통", marks: { ...all("O"), empathy: "△" } });
  assert.match(reviewHtml(missed, "복통", true), /data-study="flash"/);
  const clean = scoreRecord({ topic: "복통", marks: all("O") });
  assert.doesNotMatch(reviewHtml(clean, "복통", true), /data-study="flash"/);
});

test("나쁜 소식 전하기의 ICE 는 공통 ICE 와 따로, 이 주제 기준으로 보여 준다", () => {
  const deck = buildDeck([
    rec("a", "두통", 1, { ...all("O"), ice: "X" }),
    rec("b", BAD_NEWS, 2, { ...all("O"), consent: "N", vitals: "N", pe1: "N", pe2: "N", ice: "△" }),
  ]);
  assert.deepEqual(deck.map((c) => c.id).sort(), [`${BAD_NEWS}|ice`, "공통|ice"].sort());
  const bad = deck.find((c) => c.topic === BAD_NEWS);
  assert.match(frontHtml(bad), /나쁜 소식 면담에서 환자의 생각·걱정·기대/);
  const back = backHtml(bad, {});
  assert.match(back, /어느 정도까지 자세히 듣고 싶으세요/);
  assert.ok(!/짚이는 원인/.test(back));
  const common = deck.find((c) => c.id === "공통|ice");
  assert.match(backHtml(common, {}), /짚이는 원인/);
});
