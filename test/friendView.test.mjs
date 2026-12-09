// 친구 연습 채점 모드(2026-12-09) — 채점표 칸·점수·결과 모양.  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";
// markdown.js 의 escapeHtml 은 document 로 이스케이프한다 — evalView.test.mjs 와 같은 흉내.
globalThis.document ??= {
  createElement: () => ({
    _t: "",
    set textContent(v) { this._t = String(v ?? ""); },
    get innerHTML() { return this._t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
  }),
};
const { checklistItems, checklistHtml, initialMarks, markProgress, friendResult, cardHtml, clock, durationText, doorLink, FRIEND_MODEL } = await import("../docs/friendView.js");
const { buildRecordDocs } = await import("../docs/evalRecord.js");
const { SECTIONS } = await import("../docs/scoring.js");

test("채점표는 scoring.js 의 16칸과 같은 키·배점이다", () => {
  const keys = SECTIONS.flatMap((s) => s.items.map(([k, , p]) => `${k}:${p}`));
  assert.deepEqual(checklistItems().map((i) => `${i.key}:${i.pts}`), keys);
  assert.ok(checklistItems().every((i) => i.hint));
});

test("나쁜 소식 전하기: 칸 이름이 SPIKES 로 바뀌고 진찰 칸은 해당없음으로 잠긴다", () => {
  const items = checklistItems({ badNews: true });
  assert.equal(items.find((i) => i.key === "redflag").label, "감정 반응");
  const m = initialMarks({ noPE: true });
  assert.deepEqual(m, { consent: "N", vitals: "N", pe1: "N", pe2: "N" });
  const html = checklistHtml(m, { noPE: true, badNews: true });
  assert.match(html, /data-key="pe1" data-mark="N" aria-pressed="true" disabled/);
  assert.match(html, /이 주제는 진찰 없음/);
  assert.equal(markProgress(m).done, 4);
});

test("해당없음 단추는 신체진찰 칸에만 있다", () => {
  const html = checklistHtml({});
  assert.ok(html.includes('data-key="pe2" data-mark="N"'));
  assert.ok(!html.includes('data-key="ice" data-mark="N"'));
});

test("결과: 모두 O 면 100점 우수, 누르지 않은 칸은 X", () => {
  const all = Object.fromEntries(checklistItems().map((i) => [i.key, "O"]));
  const r = friendResult({ marks: all, topic: "가슴통증", memo: "잘함\n둘째 줄", seconds: 665 });
  assert.equal(r.record.total, 100);
  assert.equal(r.record.grade, "우수");
  assert.equal(r.record.summary, "친구 연습 · 잘함");
  assert.match(r.evalText, /면담 시간 11분 5초/);
  assert.match(r.evalText, /## 관찰자 메모\n잘함/);
  const { hpi, ...rest } = all;
  const r2 = friendResult({ marks: rest });
  assert.equal(r2.record.total, 80);
  assert.equal(r2.scored.rows.find((x) => x.key === "hpi").mark, "X");
});

test("미흡 표시는 점수는 두고 등급만 미흡, 채점문 첫 줄이 '미흡 사유:'", () => {
  const all = Object.fromEntries(checklistItems().map((i) => [i.key, "O"]));
  const r = friendResult({ marks: all, fatal: true, fatalReason: "응급 처치 안 함" });
  assert.equal(r.record.total, 100);
  assert.equal(r.record.grade, "미흡");
  assert.ok(r.evalText.startsWith("미흡 사유: 응급 처치 안 함"));
});

test("기록 문서: firestore 규칙의 필드만, source web, 전사 없음", () => {
  const r = friendResult({ marks: { intro: "O", hpi: "△" }, topic: "복통" });
  const { rec, detail } = buildRecordDocs({
    uid: "u", record: r.record, evalText: r.evalText, script: "", consent: false, topicLabel: "복통",
    sessionId: "friend-x", aiModel: FRIEND_MODEL, createdAt: 1, chunk: (t) => [t],
  });
  const allowed = ["uid", "source", "topic", "grade", "note", "hasEvaluation", "hasTranscript", "sessionId", "aiModel", "createdAt", "totalScore", "historyScore", "peScore", "ppiScore", "marks"];
  assert.deepEqual(Object.keys(rec).filter((k) => !allowed.includes(k)), []);
  assert.equal(rec.source, "web");
  assert.equal(rec.hasTranscript, false);
  assert.ok(detail.evaluationChunks && !detail.transcriptChunks);
  assert.ok(rec.note.length <= 2000);
});

test("환자 카드: 진단 칸은 접어 두고 값은 escape 한다", () => {
  const html = cardHtml({ sections: [{ title: "인물", rows: [["이름", "<b>홍</b>"]] }, { title: "진단 (학생에게 말하지 않기)", rows: [["진단", "x"]] }] });
  assert.match(html, /<details class="fr-sec" open><summary>인물/);
  assert.match(html, /<details class="fr-sec fr-dx"><summary>진단/);
  assert.ok(html.includes("&lt;b&gt;홍"));
});

test("시간·링크", () => {
  assert.equal(clock(725), "12:05");
  assert.equal(durationText(60), "1분");
  assert.equal(doorLink("https://cpxpert.web.app/", "0423"), "https://cpxpert.web.app/door.html?c=0423");
});
