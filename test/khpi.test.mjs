// 공부 탭 "국시원 임상표현 48개 + 기본진료술기 3개와 이 사이트 주제" 표.  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { khpiHtml } = await import("../docs/study.js");
const topics = JSON.parse(readFileSync(new URL("../docs/study/index.json", import.meta.url), "utf8")).topics;

test("48개 + 3개 줄, 묶인 번호 7개, 사이트 주제 수, 자료 없는 항목 표시", () => {
  const h = khpiHtml(topics);
  const [mainList, skillList] = [...h.matchAll(/<ol class="khpi-list">([\s\S]*?)<\/ol>/g)].map((m) => m[1]);
  // 바깥 줄은 48개 번호, 묶인 7개는 안쪽에 하위 번호 두 줄씩
  const outer = mainList.replace(/<ul class="khpi-sub">[\s\S]*?<\/ul>/g, "");
  assert.equal((outer.match(/<li>/g) || []).length, 48);
  assert.equal((mainList.match(/<ul class="khpi-sub">/g) || []).length, 7);
  assert.equal((skillList.match(/<li>/g) || []).length, 3);
  assert.match(mainList, /<span class="khpi-num">2<\/span><ul class="khpi-sub"><li><span class="khpi-num">2-1<\/span>가정폭력<\/li><li><span class="khpi-num">2-2<\/span>성폭력<\/li><\/ul>/);
  assert.match(h, /두 주제가 묶인 7개/);
  assert.match(h, new RegExp(`사이트 주제는 ${topics.length}개`));

  const none = [...h.matchAll(/<span class="khpi-num">([^<]+)<\/span>([^<]+) <span class="khpi-none">/g)].map((m) => m[2]);
  assert.deepEqual(none, ["나쁜 소식 전하기", "응급처치 (심정지)", "상처 관리", "채혈 및 혈관 확보"]);
});
