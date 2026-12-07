// 채점 결과 마크다운 렌더러(markdown.js).  node --test
import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { renderMarkdown } = await import("../docs/markdown.js");

test("번호 목록이 글머리표로 끊겨도 원래 번호를 이어 보인다", () => {
  const h = renderMarkdown("4. [redflag] C. 감정 반응\n- redflag: △ 설명\n5. [pmh] D. 핵심 내용\n- pmh: X 설명");
  assert.match(h, /<ol start="4"><li>\[redflag\]/);
  assert.match(h, /<ol start="5"><li>\[pmh\]/);
});

test("빈 줄로 띄운 번호 목록도 번호를 지킨다", () => {
  const h = renderMarkdown("개선점\n\n1. 첫째\n\n2. 둘째\n\n3. 셋째");
  assert.match(h, /<ol><li>첫째/);
  assert.match(h, /<ol start="2"><li>둘째/);
  assert.match(h, /<ol start="3"><li>셋째/);
});

test("이어진 번호 목록은 ol 하나", () => {
  const h = renderMarkdown("1. 가\n2. 나\n3. 다");
  assert.equal(h, "<ol><li>가</li><li>나</li><li>다</li></ol>");
});
