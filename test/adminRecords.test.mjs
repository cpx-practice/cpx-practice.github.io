// 관리자 "기록 모두 삭제" 도우미 테스트.  cd cpx-tracker && node --test test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { listUserRecords, buildBackup, backupFileName, purgeRecords, toPlain, PURGE_CHUNK } from "../docs/adminRecords.js";

// 가짜 Firestore: path → data. 일괄 쓰기는 commit 때 한꺼번에 반영하고, failAt 번째 commit 은 실패시킨다.
function fakeFs(store, { failAt = -1, deniedDetails = false } = {}) {
  let commits = 0;
  const fs = {
    collection: (_db, name) => ({ name }),
    where: (field, op, value) => ({ field, op, value }),
    query: (col, w) => ({ col: col.name, w }),
    doc: (_db, col, id) => `${col}/${id}`,
    getDocs: async (q) => {
      const docs = Object.entries(store)
        .filter(([p, d]) => p.startsWith(q.col + "/") && d[q.w.field] === q.w.value)
        .map(([p, d]) => ({ id: p.split("/")[1], data: () => d }));
      return { forEach: (f) => docs.forEach(f) };
    },
    getDoc: async (p) => {
      if (deniedDetails && p.startsWith("recordDetails/")) throw Object.assign(new Error("d"), { code: "permission-denied" });
      return { exists: () => p in store, data: () => store[p] };
    },
    writeBatch: () => {
      const ops = [];
      return {
        delete: (p) => ops.push(p),
        commit: async () => {
          if (commits++ === failAt) throw new Error("unavailable");
          assert.ok(ops.length <= 500, "일괄 쓰기 한도 500");
          for (const p of ops) delete store[p];
        },
      };
    },
  };
  return fs;
}
const ts = (iso) => ({ toDate: () => new Date(iso) });

test("다른 계정 기록은 건드리지 않고 이 계정 것만 목록·원문 함께 지운다", async () => {
  const store = {
    "records/a": { uid: "u1", topic: "두통", totalScore: 70 },
    "recordDetails/a": { uid: "u1", transcriptChunks: ["x"] },
    "records/b": { uid: "u1", topic: "복통" }, // 원문 없는 옛 기록
    "records/c": { uid: "u2", topic: "흉통" },
    "recordDetails/c": { uid: "u2" },
  };
  const fs = fakeFs(store);
  const rows = await listUserRecords(fs, null, "u1");
  assert.deepEqual(rows.map((r) => r.id).sort(), ["a", "b"]);
  const n = await purgeRecords(fs, null, rows.map((r) => r.id));
  assert.equal(n, 2);
  assert.deepEqual(Object.keys(store).sort(), ["recordDetails/c", "records/c"]);
});

test("백업: 본인 계정은 원문까지, 다른 계정은 목록 값만, 시각은 ISO", async () => {
  const store = {
    "records/a": { uid: "u1", topic: "두통", createdAt: ts("2026-12-01T00:00:00Z"), marks: { a: 1 } },
    "recordDetails/a": { uid: "u1", transcriptChunks: ["안녕하세요"], createdAt: ts("2026-12-01T00:00:00Z") },
  };
  const rows = await listUserRecords(fakeFs(store), null, "u1");
  const acct = { uid: "u1", nickname: "ASH", email: "a@b.c" };
  const now = new Date("2026-12-08T15:00:00Z");
  const own = await buildBackup(fakeFs(store), null, acct, rows, { withDetails: true, now });
  assert.equal(own.count, 1);
  assert.equal(own.includesTranscripts, true);
  assert.equal(own.records[0].createdAt, "2026-12-01T00:00:00.000Z");
  assert.deepEqual(own.records[0].detail.transcriptChunks, ["안녕하세요"]);
  const other = await buildBackup(fakeFs(store), null, acct, rows, { now });
  assert.equal(other.records[0].detail, undefined);
  assert.equal(other.records[0].topic, "두통");
  // 원문을 못 읽어도(권한) 백업은 목록 값으로 끝난다
  const denied = await buildBackup(fakeFs(store, { deniedDetails: true }), null, acct, rows, { withDetails: true, now });
  assert.equal(denied.records[0].detail, undefined);
  assert.doesNotThrow(() => JSON.stringify(own));
});

test("많으면 묶음으로 나눠 지우고, 중간 실패 시 지운 수를 알려 준다", async () => {
  const store = {};
  const ids = [];
  for (let i = 0; i < PURGE_CHUNK * 2 + 5; i++) {
    store[`records/r${i}`] = { uid: "u1" };
    store[`recordDetails/r${i}`] = { uid: "u1" };
    ids.push(`r${i}`);
  }
  const progress = [];
  await assert.rejects(purgeRecords(fakeFs(store, { failAt: 1 }), null, ids, (k) => progress.push(k)), (e) => e.deleted === PURGE_CHUNK);
  assert.deepEqual(progress, [PURGE_CHUNK]);
  assert.equal(Object.keys(store).length, (ids.length - PURGE_CHUNK) * 2);
  // 다시 누르면 남은 것을 이어서 지운다
  const fs = fakeFs(store);
  const left = (await listUserRecords(fs, null, "u1")).map((r) => r.id);
  assert.equal(await purgeRecords(fs, null, left), ids.length - PURGE_CHUNK);
  assert.equal(Object.keys(store).length, 0);
});

test("백업 파일 이름과 값 변환", () => {
  const now = new Date(2026, 11, 8, 9, 5);
  assert.equal(backupFileName({ uid: "S4b2Zqzff2", nickname: "ASH" }, now), "cpxpert-기록백업-ASH-20261208-0905.json");
  assert.equal(backupFileName({ uid: "S4b2Zqzff2XHN", nickname: "" }, now), "cpxpert-기록백업-S4b2Zqzf-20261208-0905.json");
  assert.equal(backupFileName({ uid: "x", nickname: "a/b:c" }, now), "cpxpert-기록백업-a_b_c-20261208-0905.json");
  assert.deepEqual(toPlain({ a: [ts("2026-01-01T00:00:00Z")], b: null, c: 3 }), { a: ["2026-01-01T00:00:00.000Z"], b: null, c: 3 });
});
