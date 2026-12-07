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
