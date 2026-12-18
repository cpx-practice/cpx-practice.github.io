// 끊긴 면담 이어하기(docs/ivResume.js, 2026-12-18).  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { buildResumeState, readResumeState, resumeSummary, RESUME_MAX_AGE_MS } = await import("../docs/ivResume.js");

const NOW = 1_800_000_000_000;
const base = {
  uid: "u1",
  aiSessionId: "s-abc",
  sessionId: "local-1",
  freeModel: "@cf/google/gemma",
  topicLabel: "복통",
  speaker: { sex: "F", age: 39 },
  door: { name: "심은영", vitals: { sbp: 120 } },
  exam: false,
  timerMin: 12,
  startedAt: NOW - 5 * 60000,
  walkedOut: false,
  history: [
    { role: "user", text: "어디가 불편하세요?", at: NOW - 4 * 60000 },
    { role: "assistant", text: "배가 아파요.", raw: "배가 아파요.", sig: "SIG1", at: NOW - 4 * 60000 + 900, extra: "버림" },
  ],
};

test("기본 면담 상태를 저장 꼴로 — 서명·원문은 남기고 다른 칸은 버린다", () => {
  const s = buildResumeState(base, NOW);
  assert.equal(s.v, 1);
  assert.equal(s.aiSessionId, "s-abc");
  assert.equal(s.history[1].sig, "SIG1");
  assert.equal(s.history[1].raw, "배가 아파요.");
  assert.ok(!("extra" in s.history[1]));
  assert.equal(s.savedAt, NOW);
});

test("이어 갈 수 없는 상태(세션 번호·계정 없음)는 저장하지 않는다", () => {
  assert.equal(buildResumeState({ ...base, aiSessionId: null }, NOW), null);
  assert.equal(buildResumeState({ ...base, uid: "" }, NOW), null);
  assert.equal(buildResumeState(null, NOW), null);
});

test("같은 계정·3시간 안의 저장본만 이어 간다", () => {
  const raw = JSON.stringify(buildResumeState(base, NOW));
  const s = readResumeState(raw, "u1", NOW + 60000);
  assert.equal(s.history.length, 2);
  assert.equal(s.pendingText, "");
  assert.equal(readResumeState(raw, "u2", NOW), null, "다른 계정");
  assert.equal(readResumeState(raw, "u1", NOW + RESUME_MAX_AGE_MS + 1), null, "오래됨");
  assert.equal(readResumeState("{깨짐", "u1", NOW), null);
  assert.equal(readResumeState(null, "u1", NOW), null);
  // 워커 세션 TTL(3시간)보다 짧아야 만료된 세션을 권하지 않는다.
  assert.ok(RESUME_MAX_AGE_MS < 3 * 60 * 60 * 1000);
});

test("시작한 지 3시간이 넘으면 마지막 저장이 최근이어도 이어 가지 않는다(워커 세션은 시작 때부터 3시간)", () => {
  const raw = JSON.stringify(buildResumeState({ ...base, startedAt: NOW - RESUME_MAX_AGE_MS - 1000 }, NOW));
  assert.equal(readResumeState(raw, "u1", NOW + 1000), null);
});

test("답을 못 받은 마지막 학생 말은 대화에서 빼고 입력칸으로 돌려준다", () => {
  const h = [...base.history, { role: "user", text: "평가", at: NOW }];
  const raw = JSON.stringify(buildResumeState({ ...base, history: h }, NOW));
  const s = readResumeState(raw, "u1", NOW);
  assert.equal(s.history.length, 2);
  assert.equal(s.pendingText, "평가");
});

test("안내 문구에는 주제를 싣지 않는다(무작위 케이스를 평가 전에 알면 안 된다)", () => {
  const s = readResumeState(JSON.stringify(buildResumeState(base, NOW)), "u1", NOW);
  const t = resumeSummary(s, NOW);
  assert.match(t, /5분 전 시작한 면담/);
  assert.match(t, /내가 한 말 1개/);
  assert.ok(!t.includes("복통"));
  assert.match(resumeSummary({ ...s, exam: true }, NOW), /시험 모드/);
});

test("워커 세션 TTL 이 바뀌면 이어하기 기한도 같이 본다", () => {
  // cpx-worker src/aiRoutes.js 의 SESSION_TTL_SEC = 3 * 60 * 60 과 맞춘 값이다. 이 저장소에서 워커를 읽을 수는 없어 주석으로만 묶는다.
  const src = readFileSync(new URL("../docs/ivResume.js", import.meta.url), "utf8");
  assert.match(src, /SESSION_TTL_SEC, 3시간/);
});
