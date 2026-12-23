// 사이트가 부르는 워커 경로·오류 코드·길이 제한·배점이 워커와 같은지. 옆에 cpx-worker 가 없으면 건너뛴다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SECTIONS } from "../docs/scoring.js";
const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");
const W = "../../cpx-worker/src/";
const skip = !existsSync(fileURLToPath(new URL(W + "worker.js", import.meta.url))) && "옆에 cpx-worker 가 없다";
const site = ["interview", "friend", "door", "app", "adminUsage"].map((f) => read(`../docs/${f}.js`)).join("\n");
const worker = skip ? "" : ["worker", "aiRoutes", "interviewRoutes", "friendRoutes", "auth", "aiKeyStore"].map((f) => read(`${W}${f}.js`)).join("\n");

test("사이트가 부르는 경로가 워커에 있다", { skip }, () => {
  const paths = new Set([...site.matchAll(/"(\/interview\/[a-z/]+)"/g)].map((m) => m[1]));
  assert.ok(paths.size >= 8);
  for (const p of paths) assert.ok(worker.includes(`"${p}"`), p);
});
test("사이트가 알아듣는 오류 코드는 워커가 실제로 보내는 것이다", { skip }, () => {
  const codes = new Set([...read("../docs/interview.js").matchAll(/(?:code|error) === "([a-z_]+)"/g)].map((m) => m[1]));
  assert.ok(codes.size >= 10);
  for (const c of codes) assert.ok(worker.includes(`"${c}"`), c);
});
test("면담 길이: 사이트가 막기 전에 워커가 먼저 막지 않는다(평가 한 마디 포함)", { skip }, () => {
  const s = Number(/const MAX_TURNS = (\d+)/.exec(site)[1]);
  const w = Number(/const MAX_USER_TURNS = (\d+)/.exec(read(W + "aiLimits.js"))[1]);
  assert.ok(w >= s + 1, `워커 ${w} < 사이트 ${s}+1`);
});
test("프롬프트에 적힌 배점이 점수 계산과 같다", { skip }, () => {
  const p = read(W + "interviewPrompt.js");
  const names = { intro: "도입", hpi: "주호소&현병력", ice: "ICE", redflag: "Red Flag/감별진단", pmh: "과거력·약물력·가족력·사회력", safety: "Safety Netting" };
  for (const [k, , pts] of SECTIONS[0].items) assert.ok(new RegExp(`\\d\\. ${names[k].replace(/[&/·]/g, "\\$&")} \\(${pts}점\\)`).test(p), `${k} ${pts}`);
});
