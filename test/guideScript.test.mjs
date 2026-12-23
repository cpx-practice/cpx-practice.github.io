// 공부 자료의 예시 대사대로만 말한 학생을 채점 규칙이 깎지 않는다(2026-12-23 전체 검수).
// 가이드 대사만 넣고 돌려 보니 끝인사·진찰 동의·체중 질문이 빠진 주제가 많았다.   node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { auditMarks } from "../docs/scoring.js";

const DIR = new URL("../study-guides/", import.meta.url);
const NAMES = new Map(JSON.parse(readFileSync(new URL("../docs/study/index.json", import.meta.url), "utf8")).topics.map((t) => [t.key, t.name]));
const KEYS = ["intro", "hpi", "ice", "redflag", "pmh", "safety", "consent", "vitals", "pe1", "pe2", "rapport", "order", "empathy", "summary", "language", "closing"];
const EXAM = ["혈압과 맥박을 재겠습니다.", "배를 눌러 보겠습니다.", "심장 소리를 듣겠습니다."];

const isBadNews = (f) => f.startsWith("12-");
// 진찰을 해도 되는지 묻는 대사 — 성폭력(02-2)은 "진찰과 검사를 해도 …"로 묻는다.
const ASK_EXAM = /^이제 .*괜찮으세요\?$|진찰과 검사를 해도/;
const guides = readdirSync(DIR).filter((f) => /^\d.*\.json$/.test(f)).sort();

test("가이드의 예시 대사대로 하면 채점 규칙이 깎는 칸이 없다 (나쁜 소식 전하기는 채점 방식이 달라 뺀다)", () => {
  const bad = [];
  let n = 0;
  for (const f of guides) {
    const key = f.slice(0, -5);
    if (isBadNews(f)) continue;
    const topic = NAMES.get(key);
    assert.ok(topic, `${f}: 주제 이름을 찾지 못함`);
    const talk = [];
    const say = (text, answer = "네.") => talk.push({ role: "user", text }, { role: "assistant", text: answer });
    for (const section of JSON.parse(readFileSync(new URL(f, DIR), "utf8")).script) {
      for (const { q } of section.qs) {
        say(q);
        // 진찰을 해도 되는지 묻는 대사 다음이 진찰하는 자리다.
        if (ASK_EXAM.test(q)) EXAM.forEach((t) => say(t, "(특이소견 없음)"));
      }
    }
    talk.push({ role: "user", text: "평가" });
    const record = { topic, marks: Object.fromEntries(KEYS.map((k) => [k, "O"])), missedRequired: "", fatalReason: "", fatal: false };
    for (const c of auditMarks(record, talk)) bad.push(`${key} ${topic} ${c.key}: ${c.reason}`);
    n += 1;
  }
  assert.equal(n, guides.length - 1);
  assert.deepEqual(bad, []);
});

test("진찰하는 주제의 가이드에는 진찰 전에 허락을 구하는 대사가 있다", () => {
  for (const f of guides) {
    if (isBadNews(f)) continue;
    const lines = JSON.parse(readFileSync(new URL(f, DIR), "utf8")).script.flatMap((s) => s.qs.map((q) => q.q));
    assert.ok(lines.some((q) => ASK_EXAM.test(q)), f);
  }
});
