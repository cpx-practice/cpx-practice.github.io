// 공부 자료 파일로 받기 — 문서 블록, 인쇄용 HTML, Word(.docx) 파일.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { crc32 } from "node:zlib";
import { topicBlocks, setBlocks, blocksToHtml, blocksToDocx, checklistBlocks, docName } from "../docs/studyDoc.js";
import { EXAM_SETS } from "../docs/examSets.js";

const dir = new URL("../docs/study/", import.meta.url);
const read = (f) => JSON.parse(readFileSync(new URL(f, dir)));
const exams = read("exams.json").exams;
const topics = readdirSync(dir).filter((f) => !["index.json", "exams.json"].includes(f)).map(read);
const plain = (html) => html.replace(/<br>/g, "\n").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// 압축 없는 zip 을 중앙 목록부터 따라가 읽는다 — 위치·크기·CRC 가 하나라도 틀리면 여기서 걸린다.
function unzip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const end = bytes.length - 22;
  assert.equal(v.getUint32(end, true), 0x06054b50);
  const out = {};
  let at = v.getUint32(end + 16, true);
  for (let i = 0; i < v.getUint16(end + 10, true); i++) {
    assert.equal(v.getUint32(at, true), 0x02014b50);
    const size = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true);
    const local = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    assert.equal(v.getUint32(local, true), 0x04034b50);
    const data = bytes.subarray(local + 30 + nameLen, local + 30 + nameLen + size);
    assert.equal(crc32(data), v.getUint32(at + 16, true), name);
    out[name] = new TextDecoder().decode(data);
    at += 46 + nameLen;
  }
  assert.equal(at, end);
  return out;
}

test("55개 주제 모두: 질문·비교표·진찰·검사와 치료·놓치기 쉬운 것이 문서에 빠짐없이 들어간다", () => {
  const common = /^(도입|ICE \(환자의 생각·걱정·기대\)|요약·마무리)$/;
  for (const d of topics) {
    const blocks = topicBlocks(d, exams);
    const text = plain(blocksToHtml(blocks));
    const g = d.guide || {};
    const want = [
      ...(g.script || []).filter((c) => !common.test(c.title)).flatMap((c) => [c.title, ...c.qs.flatMap((q) => [q.q, q.hint?.replace(/\.$/, ""), ...(q.ext || [])])]),
      ...(g.compare?.rows || []).flatMap((r) => [r.dx, ...r.cells]),
      ...(g.exam || []).flatMap((r) => [r.name, r.how, ...r.finds]),
      ...(g.plan || []).flatMap((r) => [r.dx, r.tests, r.tx]),
      ...(g.pitfalls || []),
      ...(g.exam ? [] : d.exams || []).map((k) => exams.find((e) => e.key === k).name),
    ].filter(Boolean);
    for (const w of want) assert.ok(text.includes(w), `${d.key}: ${w}`);
    // 검사·치료는 표(plan)나 채점표에서 온다. 채점 배점은 파일에 남기지 않는다.
    assert.ok(blocks.some((b) => b.t === "h" && /^(검사|계획)/.test(b.text)), `${d.key}: 검사·치료`);
    assert.doesNotMatch(text, /undefined|\[object|\{\{|\(\d+점\)/, d.key);
  }
});

test("Word 파일: zip 이 온전하고 태그 짝이 맞으며 글자가 그대로 들어 있다", () => {
  for (const d of topics) {
    const files = unzip(blocksToDocx(topicBlocks(d, exams), d.name));
    const doc = files["word/document.xml"];
    for (const tag of ["w:p", "w:r", "w:t", "w:tbl", "w:tr", "w:tc"]) {
      const open = (doc.match(new RegExp(`<${tag}(?: [^>]*[^/])?>`, "g")) || []).length;
      assert.equal(open, doc.split(`</${tag}>`).length - 1, `${d.key} ${tag}`);
    }
    assert.ok(doc.includes(d.guide.compare.rows[0].dx.replace(/&/g, "&amp;")), d.key);
  }
});

test("Word 파일: XML 에 못 들어가는 글자는 빼고 꺾쇠·앤드는 바꿔 쓴다", () => {
  const files = unzip(blocksToDocx([{ t: "p", runs: [{ text: "a\u0001<b> & \"c\"" }] }]));
  assert.ok(files["word/document.xml"].includes("a&lt;b&gt; &amp; &quot;c&quot;"));
});

test("여러 주제 묶음: 주제마다 새 쪽에서 시작하고, 진찰은 끝에 모으지 않고 주제마다 들어간다", () => {
  const list = EXAM_SETS.icm.topics.map((n) => topics.find((d) => d.name === n));
  assert.ok(list.every(Boolean));
  const blocks = setBlocks("ICM 대비 10개 주제", list, exams);
  const heads = blocks.filter((b) => b.t === "h");
  assert.deepEqual(heads.filter((b) => b.l === 1 && b.page).map((b) => b.text), list.map((d) => d.name));
  assert.equal(heads.filter((b) => b.text === "진찰").length, list.length);
  assert.ok(!heads.some((b) => /모음/.test(b.text)));
});

test("표가 쪽 사이에서 잘리지 않는다: keep 표는 마지막 줄만 빼고 다음 줄에 붙는다", () => {
  const doc = unzip(blocksToDocx([{ t: "table", keep: true, head: ["가", "나"], widths: [50, 50], rows: [["1", "2"], ["3", "4"]] }]))["word/document.xml"];
  const rows = doc.split("<w:tr>").slice(1);
  assert.deepEqual(rows.map((r) => r.includes("<w:keepNext/>")), [true, true, false]);
  assert.ok(rows.every((r) => r.includes("<w:cantSplit/>")));
});

test("ICM 대비 주제는 모두 진찰 표와 진단별 검사·치료 표가 있고 카드 진단을 빠뜨리지 않는다", () => {
  for (const n of EXAM_SETS.icm.topics) {
    const d = topics.find((x) => x.name === n);
    assert.ok(d.guide.exam.length >= 5 && d.guide.exam.every((r) => r.name && r.how && r.finds.length), n);
    assert.deepEqual(d.guide.plan.map((r) => r.dx).sort(), d.scenarios.map((s) => s.dx).sort(), n);
  }
});

test("채점표에서 같은 진단명이 괄호로 겹치지 않는다", () => {
  for (const d of topics) for (const m of d.checklist.matchAll(/([가-힣A-Za-z]+)\(([^()]+)\)/g)) assert.notEqual(m[1], m[2], `${d.key}: ${m[0]}`);
});

test("채점표 글 → 블록: 제목·목록·이어지는 줄", () => {
  const b = checklistBlocks("## 병력청취\n\n### A. 구토 (8점)\n- 발병 (2)\n  덧붙임\n문단");
  assert.deepEqual(b.map((x) => x.t), ["h", "p", "li", "p", "p"]);
  assert.equal(b[3].indent, true);
});

test("파일 이름에 못 쓰는 글자를 뺀다", () => {
  assert.equal(docName("목통증/허리통증", new Date(2026, 11, 22)), "CPXpert 공부 자료 - 목통증·허리통증 (2026-12-22)");
});
