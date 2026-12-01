// 첫 화면 속도 — index.html 이 모든 화면 모듈을 modulepreload 로 미리 받는지.  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../docs/", import.meta.url));
const html = readFileSync(dir + "index.html", "utf8");
const preloaded = new Set([...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]));

test("docs/*.js 가 import 하는 모듈과 firebase 모듈이 모두 modulepreload 에 있다", () => {
  const need = new Set(["app.js"]);
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".js") && f !== "sw.js")) {
    const src = readFileSync(dir + f, "utf8");
    for (const m of src.matchAll(/from "\.\/([A-Za-z]+\.js)"/g)) need.add(m[1]);
    for (const m of src.matchAll(/"(https:\/\/www\.gstatic\.com\/firebasejs\/[^"]+\.js)"/g)) need.add(m[1]);
  }
  const missing = [...need].filter((m) => !preloaded.has(m));
  assert.deepEqual(missing, [], `index.html 에 modulepreload 를 넣으세요: ${missing.join(", ")}`);
});
