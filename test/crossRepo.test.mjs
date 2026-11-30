// 저장소 사이에 손으로 맞춰 둔 값이 어긋나지 않았는지.  cd cpx-tracker && node --test
// 관리자 uid 는 규칙·사이트·워커 세 곳에, AI 제공자 목록은 사이트·워커 두 곳에 있다 — 런타임에 공유할 방법이 없어
// (규칙 파일은 import 를 못 하고, 두 저장소는 따로 배포된다) 대신 여기서 같은지 본다. 옆 저장소가 없으면 그 비교는 건너뛴다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { KEY_PROVIDERS } from "../docs/aikeys.js";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const read = (p) => readFileSync(here(p), "utf8");
const WORKER = "../../cpx-worker/src/";
const hasWorker = existsSync(here(WORKER + "worker.js"));

test("관리자 uid: firestore.rules 와 사이트(app.js)가 같다", () => {
  const rules = /function ownerUid\(\) \{ return '([^']+)'; \}/.exec(read("../firestore.rules"))?.[1];
  const site = /const OWNER_UID = "([^"]+)"/.exec(read("../docs/app.js"))?.[1];
  assert.ok(rules && site);
  assert.equal(site, rules);
});

test("관리자 uid: 워커(worker.js DEFAULT_OWNER_UID)도 같다", { skip: !hasWorker && "옆에 cpx-worker 가 없다" }, () => {
  const rules = /function ownerUid\(\) \{ return '([^']+)'; \}/.exec(read("../firestore.rules"))?.[1];
  const worker = /const DEFAULT_OWNER_UID = "([^"]+)"/.exec(read(WORKER + "worker.js"))?.[1];
  assert.equal(worker, rules);
});

test("AI 제공자 목록: 사이트(aikeys.js)와 워커(aiKeyStore.js)가 같다", { skip: !hasWorker && "옆에 cpx-worker 가 없다" }, async () => {
  const w = await import(new URL(WORKER + "aiKeyStore.js", import.meta.url));
  assert.deepEqual(KEY_PROVIDERS, w.KEY_PROVIDERS);
});
