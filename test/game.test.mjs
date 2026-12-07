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
  assert.equal(pickGame("없는게임").id, GAMES[0].id);
  assert.equal(pickGame(null).id, GAMES[0].id);
});

test("서비스 워커가 게임 페이지(/games/, /medmantle/)를 홈 저장본으로 덮지 않는다", () => {
  const sw = readFileSync(docs + "sw.js", "utf8");
  assert.match(sw, /startsWith\("\/games\/"\)\) return;/);
  assert.match(sw, /startsWith\("\/medmantle\/"\)\) return;/);
});

import { validScore, sortRows, nickOf, MAX_SCORE } from "../docs/gameRank.js";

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
});
