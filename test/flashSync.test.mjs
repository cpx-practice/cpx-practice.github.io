// 놓친 항목 카드 복습 상태를 폰·PC 가 함께 쓰기(docs/flashSync.js, 2026-12-18).  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { mergeFlashStates, pruneFlashState, sameFlashState, FLASH_CLOUD_MAX } = await import("../docs/flashSync.js");

test("카드마다 더 최근에 본 쪽을 남긴다", () => {
  const phone = { "복통|hpi": { box: 2, at: 200, due: 900 }, "공통|ice": { box: 1, at: 100, due: 500 } };
  const pc = { "복통|hpi": { box: 1, at: 150, due: 400 }, "두통|redflag": { box: 3, at: 300, due: 2000 } };
  const m = mergeFlashStates(phone, pc);
  assert.deepEqual(m["복통|hpi"], { box: 2, at: 200, due: 900 });
  assert.deepEqual(m["공통|ice"], { box: 1, at: 100, due: 500 });
  assert.deepEqual(m["두통|redflag"], { box: 3, at: 300, due: 2000 });
  assert.deepEqual(mergeFlashStates(pc, phone), m, "순서와 상관없다");
});

test("깨진 항목과 빈 값은 버린다", () => {
  assert.deepEqual(mergeFlashStates({ a: { box: 1 }, b: null, c: { box: 1, at: 1, due: 2 } }, null), { c: { box: 1, at: 1, due: 2 } });
  assert.deepEqual(mergeFlashStates(undefined, "x"), {});
});

test("상한을 넘으면 오래전에 본 카드부터 뺀다 — 규칙(firestore.rules)과 같은 800장", () => {
  const st = {};
  for (let i = 0; i < FLASH_CLOUD_MAX + 5; i++) st["c" + i] = { box: 1, at: i, due: i + 1 };
  const p = pruneFlashState(st);
  assert.equal(Object.keys(p).length, FLASH_CLOUD_MAX);
  assert.ok(!("c0" in p) && "c804" in p);
  const rules = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  assert.match(rules, new RegExp(`cards\\.size\\(\\) <= ${FLASH_CLOUD_MAX}`));
});

test("같은 상태면 올리지 않는다", () => {
  const a = { x: { box: 1, at: 1, due: 2 } };
  assert.ok(sameFlashState(a, { x: { box: 1, at: 1, due: 2 } }));
  assert.ok(!sameFlashState(a, { x: { box: 2, at: 1, due: 2 } }));
  assert.ok(!sameFlashState(a, {}));
  assert.ok(sameFlashState({}, {}));
});
