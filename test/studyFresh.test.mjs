import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

// 공부 자료(docs/study)는 워커 저장소의 카드·채점표와 study-guides 로 만든다. 원본을 고치고 다시 만들지 않으면 여기서 걸린다.
const worker = new URL("../../cpx-worker/src/cases/manifest.js", import.meta.url);
test("docs/study 가 원본으로 다시 만든 것과 같다 — 다르면 node scripts/build-study.mjs", { skip: !existsSync(worker) && "옆에 cpx-worker 저장소가 없음" }, () => {
  const r = spawnSync(process.execPath, [new URL("../scripts/build-study.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), "--check"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
