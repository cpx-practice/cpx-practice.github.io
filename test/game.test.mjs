// 게임 화면 목록(docs/game.js 의 GAMES) — 탭마다 실제 파일이 있고, 서비스 워커가 게임 페이지를 건드리지 않는지.  node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GAMES, pickGame } from "../docs/game.js";

const docs = fileURLToPath(new URL("../docs/", import.meta.url));

test("게임 id 가 겹치지 않고, 이름·주소가 있다", () => {
  const ids = GAMES.map((g) => g.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const g of GAMES) {
    assert.ok(g.name, g.id);
    assert.match(g.src, /^\/[a-z0-9/_-]+\/$/, `${g.id} 주소는 같은 사이트 안 폴더(/…/)`);
  }
});

test("사이트 저장소에 들어 있는 게임은 index.html 이 있다 (메드맨틀은 따로 배포)", () => {
  for (const g of GAMES.filter((g) => g.src.startsWith("/games/"))) {
    assert.ok(existsSync(docs + g.src.slice(1) + "index.html"), `${g.src}index.html 없음`);
  }
});

test("저장해 둔 게임이 없거나 지워졌으면 첫 게임", () => {
  assert.equal(pickGame("crossing").id, "crossing");
  assert.equal(pickGame("2048").id, "2048");
  assert.equal(pickGame("tetris").id, "tetris");
  assert.equal(pickGame("없는게임").id, GAMES[0].id);
  assert.equal(pickGame(null).id, GAMES[0].id);
});

test("서비스 워커가 게임 페이지(/games/, /medmantle/)를 홈 저장본으로 덮지 않는다", () => {
  const sw = readFileSync(docs + "sw.js", "utf8");
  assert.match(sw, /startsWith\("\/games\/"\)\) return;/);
  assert.match(sw, /startsWith\("\/medmantle\/"\)\) return;/);
});

import { validScore, sortRows, nickOf, MAX_SCORE, RANK_GAMES, tileMin, MAX_TILE } from "../docs/gameRank.js";

test("랭킹: 게임이 보낸 점수 검사 (정수·범위·동전 < 점수)", () => {
  assert.deepEqual(validScore("crossing", { score: 57, coins: 4 }), { score: 57, coins: 4 });
  assert.deepEqual(validScore("crossing", { score: 3 }), { score: 3, coins: 0 });
  for (const bad of [{ score: 0, coins: 0 }, { score: 2.5, coins: 0 }, { score: "57", coins: 0 }, { score: 2001, coins: 0 }, { score: 5, coins: 5 }, { score: 5, coins: -1 }, null]) {
    assert.equal(validScore("crossing", bad), null, JSON.stringify(bad));
  }
  assert.equal(validScore("없는게임", { score: 5, coins: 0 }), null);
});

test("랭킹: 점수 높은 순, 같으면 먼저 낸 사람이 위", () => {
  const t = (n) => ({ toMillis: () => n });
  const rows = sortRows([
    { uid: "a", best: 10, at: t(300) },
    { uid: "b", best: 30, at: t(500) },
    { uid: "c", best: 10, at: t(100) },
    { uid: "d", best: 10, at: null }, // 막 저장해 서버 시각이 아직 없는 것은 뒤로
  ]);
  assert.deepEqual(rows.map((r) => r.uid), ["b", "c", "a", "d"]);
});

test("랭킹: 이름은 12자까지, 없으면 익명", () => {
  assert.equal(nickOf("", "  ", "상혁"), "상혁");
  assert.equal(nickOf("가".repeat(20)), "가".repeat(12));
  assert.equal(nickOf(null, undefined), "익명");
});

test("랭킹: 랭킹 게임은 firestore.rules 와 gameRank.js 에 같은 점수 상한이 있다", () => {
  const rules = readFileSync(fileURLToPath(new URL("../firestore.rules", import.meta.url)), "utf8");
  const m = rules.match(/function gameRankMax\(\) \{ return (\{[^}]*\}); \}/);
  assert.ok(m, "firestore.rules 에 gameRankMax 가 없음");
  const ruleMax = JSON.parse(m[1].replace(/'/g, '"'));
  assert.deepEqual(ruleMax, MAX_SCORE);
  for (const g of GAMES.filter((g) => g.rank)) assert.ok(MAX_SCORE[g.id], `${g.id} 상한 없음`);
  const ex = rules.match(/function gameRankExtra\(\) \{ return (\{[^}]*\}); \}/);
  assert.ok(ex, "firestore.rules 에 gameRankExtra 가 없음");
  assert.deepEqual(JSON.parse(ex[1].replace(/'/g, '"')), Object.fromEntries(Object.entries(RANK_GAMES).map(([id, g]) => [id, g.extra])));
  const tm = rules.match(/function gameTileMin\(\) \{ return (\{[^}]*\}); \}/);
  assert.ok(tm, "firestore.rules 에 gameTileMin 이 없음");
  const want = {};
  for (let t = 4; t <= MAX_TILE; t *= 2) want[t] = tileMin(t);
  assert.deepEqual(JSON.parse(tm[1].replace(/'/g, '"')), want);
});

test("랭킹: 2048 — 4의 배수, 타일은 2의 거듭제곱, 타일에 맞는 최소 점수 이상", () => {
  assert.deepEqual(validScore("2048", { score: 20480, maxTile: 2048, won: true, over: true }), { score: 20480, tile: 2048 });
  assert.deepEqual(validScore("2048", { score: 4, maxTile: 4 }), { score: 4, tile: 4 });
  // 모두 4 로 나와 합친 가장 적은 점수: 8 = 4+4 → 8점, 2048 → 9×2048
  assert.deepEqual(validScore("2048", { score: 8, maxTile: 8 }), { score: 8, tile: 8 });
  assert.deepEqual(validScore("2048", { score: 18432, maxTile: 2048 }), { score: 18432, tile: 2048 });
  for (const bad of [
    { score: 20482, maxTile: 2048 }, // 4의 배수 아님
    { score: 18428, maxTile: 2048 }, // 2048 타일에 비해 너무 적음
    { score: 400, maxTile: 100 }, // 2의 거듭제곱 아님
    { score: 400, maxTile: 2 }, // 점수가 있으면 4 이상 타일이 있다
    { score: 400 }, // 타일 없음
    { score: 1000004, maxTile: 65536 }, // 상한 초과
    { score: 999996, maxTile: 131072 }, // 타일 상한 초과
  ]) {
    assert.equal(validScore("2048", bad), null, JSON.stringify(bad));
  }
});

test("랭킹: 테트리스 — 1점 단위 허용, 줄 × 100 이상, 상한", () => {
  assert.deepEqual(validScore("tetris", { score: 1501, level: 3, lines: 21 }), null); // 21줄이면 적어도 2100점
  assert.deepEqual(validScore("tetris", { score: 2101, level: 3, lines: 21 }), { score: 2101, lines: 21 });
  assert.deepEqual(validScore("tetris", { score: 37, level: 1, lines: 0 }), { score: 37, lines: 0 });
  for (const bad of [{ score: 37 }, { score: 37, lines: -1 }, { score: 37, lines: 0.5 }, { score: 2000001, lines: 0 }]) {
    assert.equal(validScore("tetris", bad), null, JSON.stringify(bad));
  }
});
