// 제보 id(하루 10건) 도우미 테스트.  cd cpx-tracker && node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { reportIdBase, writeReport, reportErrorText, REPORTS_PER_DAY } from "../docs/reportId.js";

const at = new Date("2026-11-30T23:59:00Z");

test("id 앞부분은 uid 와 UTC 날짜 — 규칙의 todayKey 와 같은 모양", () => {
  assert.equal(reportIdBase("abc123", at), "abc123_20261130_");
  assert.equal(reportIdBase("abc123", new Date("2026-01-05T00:00:00Z")), "abc123_20260105_");
});

test("이미 쓴 번호(permission-denied)는 건너뛰고 빈 번호에 쓴다", async () => {
  const used = new Set(["u_20261130_0", "u_20261130_1"]);
  const id = await writeReport("u", async (id) => {
    if (used.has(id)) throw Object.assign(new Error("denied"), { code: "permission-denied" });
  }, at);
  assert.equal(id, "u_20261130_2");
});

test("열 번 모두 막히면 daily-limit, 다른 오류는 그대로 던진다", async () => {
  const denied = async () => { throw Object.assign(new Error("d"), { code: "permission-denied" }); };
  await assert.rejects(writeReport("u", denied, at), (e) => e.code === "daily-limit");
  let tries = 0;
  await assert.rejects(writeReport("u", async () => { tries++; throw Object.assign(new Error("x"), { code: "unavailable" }); }, at), (e) => e.code === "unavailable");
  assert.equal(tries, 1);
  assert.match(reportErrorText({ code: "daily-limit" }), new RegExp(`${REPORTS_PER_DAY}건`));
});
