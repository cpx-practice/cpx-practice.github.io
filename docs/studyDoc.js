// 공부 자료를 파일로 — 주제 자료(study/*.json)를 문서 블록으로 바꾸고, 같은 블록에서 Word(.docx) 파일과 인쇄용 HTML(PDF 로 저장)을 만든다.
// 화면을 모르는 순수 함수만 둔다(test/studyDoc.test.mjs). 단추와 인쇄 호출은 study.js.
//
// .docx 는 XML 몇 개를 압축 없이 묶은 zip 이라 라이브러리 없이 직접 만든다. PDF 는 기록 상세와 같이 브라우저 인쇄로 넘긴다 —
// 직접 만들면 한글 글꼴 몇 MB 를 실어야 한다(export.js 머리말).
//
// 블록: { t:"h", l:1~3, text, page? } / { t:"p", runs, hint?, indent?, keep? } / { t:"li", runs } / { t:"q", n, asks, hint?, ext? }
//       / { t:"table", head?, rows, widths } — runs 는 [{ text, b?, c? }], c 는 "danger" | "muted", widths 는 백분율.

// XML 에 못 들어가는 제어 문자는 뺀다 — 하나라도 섞이면 Word 가 파일을 열지 못한다.
// eslint-disable-next-line no-control-regex
const xml = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const esc = xml; // HTML 에도 같은 규칙이면 된다

const run = (text, o = {}) => ({ text: String(text ?? ""), ...o });
const h = (l, text, o = {}) => ({ t: "h", l, text, ...o });
const p = (text, o = {}) => ({ t: "p", runs: Array.isArray(text) ? text : [run(text)], ...o });
// 바로 아래 목록과 떨어지지 않아야 하는 작은 제목
const label = (text, c) => p([run(text, { b: true, ...(c ? { c } : {}) })], { keep: true });
const li = (text) => ({ t: "li", runs: Array.isArray(text) ? text : [run(text)] });

// 가이드 질문은 한 줄에 여러 개가 묶여 있다 — 화면(study.js qLines)과 같이 물음표마다 줄을 나눈다.
const askLines = (q) => (String(q).match(/[^?？]+[?？]?/g) || []).map((s) => s.trim()).filter(Boolean);
const join = (arr) => (arr || []).filter(Boolean).join(" · ");
const pairs = (arr) => (arr || []).map((x) => `${x.label}: ${x.text}`).join("\n");

// 채점표(마크다운) → 블록. 제목·목록·이어지는 줄만 쓰는 단순한 글이다.
export function checklistBlocks(md) {
  const out = [];
  for (const raw of String(md || "").split("\n")) {
    const line = raw.replace(/\*\*/g, "");
    if (!line.trim()) continue;
    const head = /^(#{2,4})\s+(.*)$/.exec(line);
    if (head) out.push(head[1].length === 2 ? h(3, head[2]) : label(head[2]));
    else if (/^\s*-\s+/.test(line)) out.push(li(line.replace(/^\s*-\s+/, "")));
    else out.push(p(line.trim(), /^\s/.test(line) ? { indent: true, hint: true } : {}));
  }
  return out;
}

function guideBlocks(g, situ) {
  const out = [];
  const sm = g.summary || {};
  out.push(h(2, "한눈에 보기"));
  if (sm.emergency?.length) out.push(label(situ ? "먼저 챙길 것" : "먼저 가릴 응급", "danger"), ...sm.emergency.map(li));
  if (sm.common?.length) out.push(p([run(situ ? "나오는 상황: " : "흔한 원인: ", { b: true }), run(sm.common.join(", "))]));
  if (sm.strategy) out.push(p(sm.strategy));

  if (g.script?.length) {
    out.push(h(2, "면담 순서"));
    out.push(p("한 번호에 묶인 질문도 실제 면담에서는 한 번에 하나씩 묻습니다.", { hint: true }));
    let n = 0;
    for (const cat of g.script) {
      out.push(h(3, `${cat.cat}. ${cat.title}`));
      if (cat.note) out.push(p(cat.note, { hint: true }));
      for (const x of cat.qs || []) out.push({ t: "q", n: ++n, asks: askLines(x.q), hint: x.hint || "", ext: x.ext || [] });
    }
  } else if (g.flow?.length) {
    out.push(h(2, "면담 흐름"));
    out.push({
      t: "table",
      head: ["단계", "이렇게 묻는다", "이런 답이면 → 생각할 진단"],
      widths: [20, 38, 42],
      rows: g.flow.map((f) => [f.step + (f.why ? `\n${f.why}` : ""), (f.ask || []).join("\n"), (f.sorts || []).map((s) => `${s.if} → ${s.then}`).join("\n")]),
    });
  }
  const c = g.compare;
  if (c?.rows?.length) {
    out.push(h(2, situ ? "상황별 비교표" : "감별 비교표"));
    const w = Math.floor(76 / c.cols.length);
    out.push({ t: "table", head: ["진단", ...c.cols], widths: [100 - w * c.cols.length, ...c.cols.map(() => w)], rows: c.rows.map((r) => [r.dx, ...r.cells]) });
    if (c.rows.some((r) => r.cells.some((x) => String(x).includes("±")))) out.push(p("± 표시 소견은 환자에 따라 있을 수도, 없을 수도 있습니다.", { hint: true }));
  }
  if (g.plan?.length) {
    out.push(h(2, "진단별 검사와 치료"));
    out.push({ t: "table", head: ["진단", "검사", "치료와 교육"], widths: [22, 36, 42], rows: g.plan.map((r) => [r.dx, r.tests, r.tx]) });
  }
  if (g.pitfalls?.length) out.push(h(2, "놓치기 쉬운 것"), ...g.pitfalls.map(li));
  return out;
}

function examBlocks(e, l = 3) {
  const out = [h(l, e.name)];
  if (e.when) out.push(p(e.when, { hint: true }));
  if (e.say?.length) out.push(label("이렇게 말한다"), ...e.say.map((x) => li(`“${x}”`)));
  for (const s of e.steps || []) out.push(label(s.title), ...(s.items || []).map(li));
  if (e.tips?.length) out.push(label("놓치기 쉬운 것", "danger"), ...e.tips.map(li));
  if (e.source) out.push(p(`출처: ${e.source}`, { hint: true }));
  return out;
}

function scenarioBlocks(s) {
  const rows = [
    ["환자", s.who],
    ["첫마디", s.opening ? `“${s.opening}”` : ""],
    ...(s.hpi || []).map((x) => [x.label, x.text]),
    ["있는 증상", join(s.positive)],
    ["없는 증상", join(s.negative)],
    ["과거력·약", pairs(s.history)],
    ["활력징후", join(s.vitals)],
    ["이상 진찰 소견", pairs(s.pe)],
    ["진찰 때 지킬 점", pairs(s.peNotes)],
    ["꼭 물을 것", (s.flags || []).map((f) => `${f.q} → ${f.a}`).join("\n")],
  ].filter(([, v]) => v);
  return [h(3, s.dx), { t: "table", widths: [20, 80], rows }];
}

const SITUATION = new Set(["12-breaking-bad-news"]);

/** 주제 하나. exams 는 진찰 방법 카드 전체(study/exams.json) — withExams 가 false 면 이름만 적는다(여러 주제를 묶을 때 뒤에 한 번만 싣는다). */
export function topicBlocks(d, exams = [], { page = false, withExams = true } = {}) {
  const situ = SITUATION.has(d.key);
  const mine = (d.exams || []).map((k) => exams.find((e) => e.key === k)).filter(Boolean);
  const out = [h(1, d.name, { page }), p(`${situ ? "상황" : "감별 진단"} ${d.scenarios.length}가지: ${d.scenarios.map((s) => s.dx).join(", ")}`, { hint: true })];
  if (d.guide) out.push(...guideBlocks(d.guide, situ));
  out.push(h(2, situ ? "상황별 단서와 문답" : "진단별 단서와 문답"), ...d.scenarios.flatMap(scenarioBlocks));
  if (mine.length) {
    out.push(h(2, "진찰 방법"));
    if (withExams) out.push(...mine.flatMap((e) => examBlocks(e)));
    else out.push(p(`${mine.map((e) => e.name).join(", ")} — 순서는 문서 끝의 "진찰 방법 모음"에 있습니다.`));
  }
  out.push(h(2, `채점 기준${d.commonChecklist ? " (공통)" : ""}`), ...checklistBlocks(d.checklist));
  return out;
}

/** 여러 주제를 한 문서로. 진찰 방법 카드는 겹치므로 맨 뒤에 한 번만 싣는다. */
export function setBlocks(title, topics, exams = []) {
  const keys = new Set(topics.flatMap((d) => d.exams || []));
  const used = exams.filter((e) => keys.has(e.key));
  return [
    h(1, title),
    p(`주제 ${topics.length}개를 묶은 공부 자료입니다.`, { hint: true }),
    ...topics.map((d, i) => p(`${i + 1}. ${d.name}`)),
    ...topics.flatMap((d) => topicBlocks(d, exams, { page: true, withExams: false })),
    ...(used.length ? [h(1, "진찰 방법 모음", { page: true }), ...used.flatMap((e) => examBlocks(e, 2))] : []),
  ];
}

/** 파일 이름에 못 쓰는 글자를 뺀다("관절통증/부기" → "관절통증·부기"). */
export function docName(title, now = new Date()) {
  const d = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  return `CPXpert 공부 자료 - ${String(title).replace(/\s*\/\s*/g, "·").replace(/[\\:*?"<>|]/g, "")} (${d})`;
}

// ---------------------------------------------------------------- 인쇄용 HTML

const runHtml = (r) => {
  const t = esc(r.text).replace(/\n/g, "<br>");
  const c = r.c ? `<span class="pd-${r.c}">${t}</span>` : t;
  return r.b ? `<b>${c}</b>` : c;
};
export function blocksToHtml(blocks) {
  let out = "";
  let list = false;
  const close = () => {
    if (list) out += "</ul>";
    list = false;
  };
  for (const b of blocks) {
    if (b.t === "li") {
      if (!list) out += "<ul>";
      list = true;
      out += `<li>${b.runs.map(runHtml).join("")}</li>`;
      continue;
    }
    close();
    if (b.t === "h") out += `<h${b.l}${b.page ? ' class="pd-page"' : ""}>${esc(b.text)}</h${b.l}>`;
    else if (b.t === "p") out += `<p class="${[b.hint && "pd-muted", b.indent && "pd-indent", b.keep && "pd-label"].filter(Boolean).join(" ")}">${b.runs.map(runHtml).join("")}</p>`;
    else if (b.t === "q")
      out +=
        `<div class="pd-q"><span class="pd-n">${b.n}.</span><div>${b.asks.map((a) => `<div>“${esc(a)}”</div>`).join("")}` +
        (b.hint ? `<div class="pd-muted">${esc(b.hint)}</div>` : "") +
        (b.ext.length ? `<div class="pd-danger">배제: ${esc(b.ext.join(", "))}</div>` : "") +
        `</div></div>`;
    else if (b.t === "table") {
      const cell = (x) => esc(x).replace(/\n/g, "<br>");
      out +=
        `<table><colgroup>${b.widths.map((w) => `<col style="width:${w}%">`).join("")}</colgroup>` +
        (b.head ? `<thead><tr>${b.head.map((x) => `<th>${cell(x)}</th>`).join("")}</tr></thead>` : "") +
        `<tbody>${b.rows.map((r) => `<tr>${r.map((x, i) => (i ? `<td>${cell(x)}</td>` : `<th>${cell(x)}</th>`)).join("")}</tr>`).join("")}</tbody></table>`;
    }
  }
  close();
  return out;
}

// ---------------------------------------------------------------- Word(.docx)

const COLOR = { danger: "B42318", muted: "5B6472" };
const wRun = (r) => {
  const pr = (r.b ? "<w:b/>" : "") + (r.c ? `<w:color w:val="${COLOR[r.c]}"/>` : "") + (r.size ? `<w:sz w:val="${r.size}"/><w:szCs w:val="${r.size}"/>` : "");
  const body = String(r.text).split("\n").map((t) => `<w:t xml:space="preserve">${xml(t)}</w:t>`).join("<w:br/>");
  return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}${body}</w:r>`;
};
const wP = (runs, pPr = "") => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${runs.map(wRun).join("")}</w:p>`;
const PAGE_W = 9866; // A4 세로에서 좌우 여백 18mm 를 뺀 너비(twip)

function wTable(b) {
  const w = b.widths.map((x) => Math.round((PAGE_W * x) / 100));
  const cell = (text, i, head) =>
    `<w:tc><w:tcPr><w:tcW w:w="${w[i]}" w:type="dxa"/>${head || i === 0 ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF2F7"/>' : ""}</w:tcPr>` +
    String(text ?? "").split("\n").map((t) => wP([run(t, { b: head || i === 0 })], '<w:pStyle w:val="Cell"/>')).join("") +
    `</w:tc>`;
  // 긴 칸은 다음 쪽으로 이어지게 두고(cantSplit 을 쓰면 빈 자리가 크게 남는다), 머리 행은 쪽마다 되풀이한다.
  const row = (cells, head) => `<w:tr>${head ? "<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>" : ""}${cells.map((x, i) => cell(x, i, head)).join("")}</w:tr>`;
  const side = (n) => `<w:${n} w:val="single" w:sz="4" w:space="0" w:color="B8C0CC"/>`;
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${w.reduce((a, x) => a + x, 0)}" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(side).join("")}</w:tblBorders>` +
    `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${w.map((x) => `<w:gridCol w:w="${x}"/>`).join("")}</w:tblGrid>` +
    (b.head ? row(b.head, true) : "") +
    b.rows.map((r) => row(r, false)).join("") +
    `</w:tbl>${wP([], '<w:spacing w:after="60" w:line="120" w:lineRule="exact"/>')}`
  );
}

function wBlock(b) {
  if (b.t === "h") return wP([run(b.text)], `<w:pStyle w:val="Heading${b.l}"/>${b.page ? "<w:pageBreakBefore/>" : ""}`);
  if (b.t === "p") return wP(b.hint ? b.runs.map((r) => ({ c: "muted", size: 18, ...r })) : b.runs, (b.keep ? '<w:keepNext/><w:spacing w:before="100" w:after="40"/>' : "") + (b.indent ? '<w:ind w:left="360"/>' : ""));
  if (b.t === "li") return wP(b.runs, '<w:pStyle w:val="ListBullet"/>');
  if (b.t === "table") return wTable(b);
  // 질문 — 번호 뒤에 질문 줄, 이유, 배제할 질환을 내어쓰기로 맞춘다.
  const ind = '<w:ind w:left="480" w:hanging="480"/>';
  const rows = b.asks.map((a, i) => {
    const pPr = `<w:keepNext/><w:tabs><w:tab w:val="left" w:pos="480"/></w:tabs><w:spacing w:before="${i ? 0 : 80}" w:after="0"/>${ind}`;
    return `<w:p><w:pPr>${i || b.hint || b.ext.length ? pPr : pPr.replace("<w:keepNext/>", "")}</w:pPr>${i ? "" : wRun(run(`${b.n}.`))}<w:r><w:tab/></w:r>${wRun(run(`“${a}”`, { b: true }))}</w:p>`;
  });
  const under = '<w:spacing w:after="0"/><w:ind w:left="480"/>';
  if (b.hint) rows.push(wP([run(b.hint, { c: "muted", size: 18 })], under));
  if (b.ext.length) rows.push(wP([run(`배제: ${b.ext.join(", ")}`, { c: "danger", size: 18 })], under));
  return rows.join("");
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const FONT = '<w:rFonts w:ascii="Malgun Gothic" w:hAnsi="Malgun Gothic" w:eastAsia="맑은 고딕" w:cs="Malgun Gothic"/>';
const heading = (n, size, before, after, color) =>
  `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
  `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
const STYLES =
  `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr>${FONT}<w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault>` +
  `<w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
  heading(1, 36, 0, 120, "12355B") + heading(2, 26, 320, 100, "12355B") + heading(3, 22, 200, 60, "1F2933") +
  `<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr><w:spacing w:after="30"/></w:pPr></w:style>` +
  `<w:style w:type="paragraph" w:customStyle="1" w:styleId="Cell"><w:name w:val="Cell"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="252" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style></w:styles>`;
const NUMBERING =
  `${HEAD}<w:numbering ${NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/>` +
  `<w:pPr><w:ind w:left="360" w:hanging="220"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
const field = (code) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const TYPES =
  `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
  [["/word/document.xml", "wordprocessingml.document.main"], ["/word/styles.xml", "wordprocessingml.styles"], ["/word/numbering.xml", "wordprocessingml.numbering"], ["/word/footer1.xml", "wordprocessingml.footer"]]
    .map(([n, t]) => `<Override PartName="${n}" ContentType="application/vnd.openxmlformats-officedocument.${t}+xml"/>`).join("") +
  `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join("")}</Relationships>`;

/** 블록 → .docx 바이트(Uint8Array). */
export function blocksToDocx(blocks, title = "CPXpert 공부 자료") {
  const doc =
    `${HEAD}<w:document ${NS}><w:body>${blocks.map(wBlock).join("")}` +
    `<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1020" w:right="1020" w:bottom="1020" w:left="1020" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const footer = `${HEAD}<w:ftr ${NS}><w:p><w:pPr><w:jc w:val="center"/></w:pPr>${wRun(run("CPXpert 공부 자료 · ", { c: "muted", size: 16 }))}${field("PAGE")}</w:p></w:ftr>`;
  const core = `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(title)}</dc:title><dc:creator>CPXpert</dc:creator></cp:coreProperties>`;
  return zip([
    ["[Content_Types].xml", TYPES],
    ["_rels/.rels", rels([["rId1", `${REL}/officeDocument`, "word/document.xml"], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"]])],
    ["docProps/core.xml", core],
    ["word/document.xml", doc],
    ["word/_rels/document.xml.rels", rels([["rId1", `${REL}/styles`, "styles.xml"], ["rId2", `${REL}/numbering`, "numbering.xml"], ["rId3", `${REL}/footer`, "footer1.xml"]])],
    ["word/styles.xml", STYLES],
    ["word/numbering.xml", NUMBERING],
    ["word/footer1.xml", footer],
  ]);
}

let crcTable = null;
function crc32(bytes) {
  crcTable ||= Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** 압축 없이 묶는 zip. files: [[이름, 글]] */
export function zip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let at = 0;
  for (const [name, text] of files) {
    const nameB = enc.encode(name);
    const data = enc.encode(text);
    // 두 머리말이 함께 쓰는 칸: 필요 버전 2.0, 이름은 UTF-8(0x0800), 압축 없음, 날짜는 1980-01-01 고정, CRC, 크기 둘, 이름 길이, 덧붙임 0.
    const common = new DataView(new ArrayBuffer(26));
    [[0, 20], [2, 0x0800], [4, 0], [6, 0], [8, 0x21]].forEach(([o, v]) => common.setUint16(o, v, true));
    common.setUint32(10, crc32(data), true);
    common.setUint32(14, data.length, true);
    common.setUint32(18, data.length, true);
    common.setUint16(22, nameB.length, true);
    const shared = new Uint8Array(common.buffer);
    parts.push(Uint8Array.of(0x50, 0x4b, 3, 4), shared, nameB, data);
    const tail = new DataView(new ArrayBuffer(14)); // 설명 길이·디스크 번호·속성은 0, 마지막 4바이트가 파일 위치
    tail.setUint32(10, at, true);
    central.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), shared, new Uint8Array(tail.buffer), nameB);
    at += 4 + shared.length + nameB.length + data.length;
  }
  const size = central.reduce((a, x) => a + x.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, x) => a + x.length, 0));
  let o = 0;
  for (const x of all) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}
