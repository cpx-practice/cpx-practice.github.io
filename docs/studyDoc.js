// 공부 자료를 파일로 — 주제 자료(study/*.json)를 문서 블록으로 바꾸고, 같은 블록에서 Word(.docx) 파일과 인쇄용 HTML(PDF 로 저장)을 만든다.
// 화면을 모르는 순수 함수만 둔다(test/studyDoc.test.mjs). 단추와 인쇄 호출은 study.js.
//
// .docx 는 XML 몇 개를 압축 없이 묶은 zip 이라 라이브러리 없이 직접 만든다. PDF 는 기록 상세와 같이 브라우저 인쇄로 넘긴다 —
// 직접 만들면 한글 글꼴 몇 MB 를 실어야 한다(export.js 머리말).
//
// 파일은 화면의 요약본이다(2026-12-22 사용자 요청): 질문·감별 비교표·진찰·검사와 치료·놓치기 쉬운 것만 주제마다 3쪽 안팎으로 싣고,
// 진단별 단서와 문답, 채점 기준 전문은 화면에만 둔다. 진찰은 문서 끝에 모으지 않고 그 주제 안에 넣는다.
//
// 블록: { t:"h", l:1~3, text, page? } / { t:"p", runs, hint?, indent?, keep? } / { t:"li", runs }
//       / { t:"table", head?, rows, widths, keep? } — runs 는 [{ text, b?, c? }], c 는 "danger" | "muted", widths 는 백분율.
//       rows 의 한 줄은 칸 배열이거나, 칸을 모두 합친 { group: "소제목" } 또는 { wide: runs }. 칸은 글이나 runs. keep 이면 표를 쪽 사이에서 나누지 않는다.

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

// 진단이 아니라 상황을 다루는 주제(study.js SITUATION_TOPICS 와 같다)
const SITUATION = new Set(["12-breaking-bad-news"]);

// 채점표에서 "## 제목" 한 칸만 꺼낸다(제목 줄은 뺀다). 배점 괄호 "(3)"·"(12점)"은 읽는 데 방해가 되어 지운다.
function checklistSection(md, re) {
  const part = String(md || "").split(/^(?=## )/m).find((x) => re.test(x.split("\n")[0]));
  if (!part) return [];
  const body = part.split("\n").slice(1).join("\n").replace(/^### [A-Z]\. (핵심 진찰|마무리).*$/gm, "").replace(/\s*\(\d+점?\)/g, "");
  return checklistBlocks(body);
}

// 어느 주제나 같은 말(도입·ICE·마무리)은 질문 표에서 빼고 한 줄로 적는다. 제목이 다르면(나쁜 소식 전하기의 "소식 전달" 등) 그 주제만의 내용이라 싣는다.
const COMMON_CATS = new Set(["도입", "ICE (환자의 생각·걱정·기대)", "요약·마무리"]);
const COMMON_LINE = "인사·자기소개·환자 확인 → 열린 질문으로 시작 → (아래 질문) → 어떤 병 같은지·가장 걱정되는 것·바라는 도움 묻기 → 들은 내용 요약과 확인 → 진찰 결과와 계획 설명 → 더 궁금한 점 묻기";

function askTable(script, situ) {
  const rows = [];
  for (const cat of script) {
    if (COMMON_CATS.has(cat.title)) continue;
    rows.push({ group: cat.title });
    if (cat.note) rows.push({ wide: [run(cat.note, { c: "muted" })] }); // 묻는 순서 안내 — 화면에는 있는데 파일에서 빠져 있었다
    const bare = []; // 해설이 없는 질문은 빈칸을 남기지 않게 그 묶음 끝에 한 줄로 모은다
    for (const x of cat.qs || []) {
      const ext = (x.ext || []).join(", ");
      const hint = x.hint && x.hint.replace(/\.$/, "") !== ext ? x.hint : ""; // 해설이 배제할 질환 이름뿐이면 한 번만 적는다
      const right = [];
      if (hint) right.push(run(hint));
      if (ext) right.push(run(`${hint ? " " : ""}배제: ${ext}`, { c: "danger" }));
      if (right.length) rows.push([x.q, right]);
      else bare.push(x.q);
    }
    if (bare.length) rows.push({ wide: [run("더 물을 것: ", { b: true }), run(bare.join(" "))] });
  }
  return { t: "table", head: situ ? ["이렇게 말한다", "이유와 이어 갈 방법"] : ["이렇게 묻는다", "답에서 볼 것"], widths: [46, 54], rows, plain: true };
}

// 진찰 — 주제에 맞춰 쓴 표(guide.exam)가 있으면 그것을, 없으면 채점표의 진찰 칸과 진찰 방법 카드의 순서를 줄여 싣는다.
function examPart(d, exams) {
  const rows = d.guide?.exam;
  if (rows?.length) return [h(2, "진찰"), { t: "table", keep: true, head: ["진찰", "이렇게 한다", "소견 → 생각할 진단"], widths: [15, 42, 43], rows: rows.map((r) => [r.name, r.how, r.finds.join("\n")]) }];
  const list = checklistSection(d.checklist, /진찰/);
  const cards = (d.exams || []).map((k) => exams.find((e) => e.key === k)).filter(Boolean);
  if (!list.length && !cards.length) return [];
  const out = [h(2, "진찰"), ...list];
  for (const e of cards) {
    // 인사·손 씻기·마무리 인사는 카드마다 같아 뺀다.
    const steps = (e.steps || []).filter((s) => !/^(준비|마무리)$/.test(s.title));
    out.push(h(3, `${e.name} 순서`), { t: "table", keep: true, widths: [20, 80], rows: steps.map((s) => [s.title, s.items.filter((x) => !/^(인사하고|목적과 방법을 설명)/.test(x)).join(" → ")]) });
  }
  return out;
}

function planPart(d) {
  if (d.guide?.plan?.length) return [h(2, "검사와 치료"), { t: "table", keep: true, head: ["진단", "검사", "치료와 교육"], widths: [18, 36, 46], rows: d.guide.plan.map((r) => [r.dx, r.tests, r.tx]) }];
  const list = checklistSection(d.checklist, /추정진단|계획/);
  return list.length ? [h(2, SITUATION.has(d.key) ? "계획과 마무리" : "검사·치료·교육"), ...list] : [];
}

/** 주제 하나. exams 는 진찰 방법 카드 전체(study/exams.json). common 이 false 면 모든 주제에 같은 면담 틀 줄을 뺀다(묶음은 첫 쪽에 한 번 싣는다). */
export function topicBlocks(d, exams = [], { page = false, common = true } = {}) {
  const situ = SITUATION.has(d.key);
  const g = d.guide || {};
  const sm = g.summary || {};
  const out = [h(1, d.name, { page })];
  if (sm.common?.length) out.push(p([run(situ ? "나오는 상황: " : "흔한 원인: ", { b: true }), run(sm.common.join(", "))]));
  if (sm.emergency?.length) out.push(p([run(situ ? "먼저 챙길 것: " : "먼저 가릴 응급: ", { b: true, c: "danger" }), run(sm.emergency.join(" / "))]));
  if (sm.strategy) out.push(p([run("전략: ", { b: true }), run(sm.strategy)]));
  if (g.script?.length) {
    out.push(h(2, situ ? "면담 순서" : "면담 질문"));
    if (common && g.script.some((c) => COMMON_CATS.has(c.title))) out.push(p([run("면담 틀: ", { b: true }), run(COMMON_LINE)], { hint: true }));
    out.push(askTable(g.script, situ));
  }
  if (g.pitfalls?.length) out.push(h(2, "놓치기 쉬운 것"), ...g.pitfalls.map(li));
  // 진찰 표까지 갖춘 주제는 첫 쪽에 묻는 것, 새 쪽에 비교·진찰·검사와 치료가 한 쪽씩 들어간다. 나머지는 분량이 제각각이라 이어서 흐르게 둔다.
  const c = g.compare;
  if (c?.rows?.length) {
    out.push(h(2, situ ? "상황별 비교표" : "감별 비교표", { page: !!g.exam?.length }));
    const w = Math.floor(80 / c.cols.length);
    out.push({ t: "table", keep: true, head: [situ ? "상황" : "진단", ...c.cols], widths: [100 - w * c.cols.length, ...c.cols.map(() => w)], rows: c.rows.map((r) => [r.dx, ...r.cells]) });
  }
  return [...out, ...examPart(d, exams), ...planPart(d)];
}

/** 여러 주제를 한 문서로. 첫 쪽은 차례와 모든 주제에 같은 면담 틀, 그다음 주제마다 새 쪽. */
export function setBlocks(title, topics, exams = []) {
  return [
    h(1, title),
    p("핵심만 추린 요약본입니다. 진단별 문답과 채점 기준 전문은 사이트 공부 탭에 있습니다.", { hint: true }),
    h(2, "차례"),
    ...topics.map((d, i) => p(`${i + 1}. ${d.name}`)),
    h(2, "모든 주제에 같은 면담 틀"),
    ...COMMON_LINE.split(" → ").filter((x) => !x.startsWith("(")).map(li),
    h(2, "읽는 법"),
    li("질문은 실제 면담에서 한 번에 하나씩 묻습니다. 한 칸에 묶인 질문도 나누어 물으세요."),
    li("“배제”는 이 주제의 출제 진단이 아니어도 그 질문으로 꼭 지워야 하는 질환입니다."),
    li("± 표시 소견은 환자에 따라 있을 수도, 없을 수도 있습니다."),
    li("진찰마다 무엇을 왜 하는지 먼저 설명하고 동의를 받은 뒤 손을 씻고 시작하며, 끝나면 결과를 쉬운 말로 알려 줍니다."),
    ...topics.flatMap((d) => topicBlocks(d, exams, { page: true, common: false })),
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
    else if (b.t === "table") {
      const cell = (x) => (Array.isArray(x) ? x.map(runHtml).join("") : esc(x).replace(/\n/g, "<br>"));
      const row = (r) =>
        r.wide
          ? `<tr><td colspan="${b.widths.length}">${cell(r.wide)}</td></tr>`
          : r.group
          ? `<tr class="pd-group"><th colspan="${b.widths.length}">${cell(r.group)}</th></tr>`
          : `<tr>${r.map((x, i) => (i || b.plain ? `<td>${cell(x)}</td>` : `<th>${cell(x)}</th>`)).join("")}</tr>`;
      out +=
        `<table${b.keep ? ' class="pd-keep"' : ""}><colgroup>${b.widths.map((w) => `<col style="width:${w}%">`).join("")}</colgroup>` +
        (b.head ? `<thead><tr>${b.head.map((x) => `<th>${cell(x)}</th>`).join("")}</tr></thead>` : "") +
        `<tbody>${b.rows.map(row).join("")}</tbody></table>`;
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
const PAGE_W = 10318; // A4 세로에서 좌우 여백 14mm 를 뺀 너비(twip)

// 여러 줄 글(runs)을 줄바꿈마다 문단으로 나눈다.
const toLines = (runs) => {
  const lines = [[]];
  for (const r of runs) {
    String(r.text).split("\n").forEach((t, i) => {
      if (i) lines.push([]);
      if (t) lines[lines.length - 1].push({ ...r, text: t });
    });
  }
  return lines;
};

function wTable(b) {
  const w = b.widths.map((x) => Math.round((PAGE_W * x) / 100));
  const cell = (x, i, { head, group, wide, next }) => {
    const strong = head || group || (i === 0 && !b.plain);
    const span = group || wide;
    const runs = (Array.isArray(x) ? x : [run(x)]).map((r) => (strong ? { ...r, b: true } : r));
    return (
      `<w:tc><w:tcPr><w:tcW w:w="${span ? w.reduce((a, y) => a + y, 0) : w[i]}" w:type="dxa"/>${span ? `<w:gridSpan w:val="${w.length}"/>` : ""}${strong ? `<w:shd w:val="clear" w:color="auto" w:fill="${head ? "DCE6F1" : "EEF2F7"}"/>` : ""}</w:tcPr>` +
      toLines(runs).map((l) => wP(l, `<w:pStyle w:val="Cell"/>${next ? "<w:keepNext/>" : ""}`)).join("") +
      `</w:tc>`
    );
  };
  // 한 줄은 쪽 사이에서 나누지 않고(cantSplit), 머리 행은 쪽마다 되풀이한다. next 는 다음 줄과 같은 쪽에 두라는 표시 —
  // 소제목 줄은 언제나, keep 표는 마지막 줄만 빼고 모두 붙여 표 전체가 한 쪽에 남는다.
  const row = (r, o) => {
    const cells = r.group ? [r.group] : r.wide ? [r.wide] : r;
    return `<w:tr><w:trPr><w:cantSplit/>${o.head ? "<w:tblHeader/>" : ""}</w:trPr>${cells.map((x, i) => cell(x, i, { ...o, group: !!r.group, wide: !!r.wide })).join("")}</w:tr>`;
  };
  const side = (n) => `<w:${n} w:val="single" w:sz="4" w:space="0" w:color="B8C0CC"/>`;
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${w.reduce((a, x) => a + x, 0)}" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(side).join("")}</w:tblBorders>` +
    `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="18" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="18" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${w.map((x) => `<w:gridCol w:w="${x}"/>`).join("")}</w:tblGrid>` +
    (b.head ? row(b.head, { head: true, next: true }) : "") +
    b.rows.map((r, i) => row(r, { next: !!r.group || (!!b.keep && i < b.rows.length - 1) })).join("") +
    `</w:tbl>${wP([], '<w:spacing w:after="60" w:line="120" w:lineRule="exact"/>')}`
  );
}

function wBlock(b) {
  if (b.t === "h") return wP([run(b.text)], `<w:pStyle w:val="Heading${b.l}"/>${b.page ? "<w:pageBreakBefore/>" : ""}`);
  if (b.t === "p") return wP(b.hint ? b.runs.map((r) => ({ c: "muted", size: 18, ...r })) : b.runs, (b.keep ? '<w:keepNext/><w:spacing w:before="100" w:after="40"/>' : "") + (b.indent ? '<w:ind w:left="360"/>' : ""));
  if (b.t === "li") return wP(b.runs, '<w:pStyle w:val="ListBullet"/>');
  return wTable(b);
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const FONT = '<w:rFonts w:ascii="Malgun Gothic" w:hAnsi="Malgun Gothic" w:eastAsia="맑은 고딕" w:cs="Malgun Gothic"/>';
const heading = (n, size, before, after, color) =>
  `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
  `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}" w:line="240" w:lineRule="auto"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="${color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr></w:style>`;
// 본문과 표 줄 높이는 고정값(exact)이다 — 맑은 고딕은 "한 줄" 간격이 다른 글꼴보다 넓어, 비율로 두면 PC 마다 쪽이 다르게 넘어간다.
const STYLES =
  `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr>${FONT}<w:sz w:val="19"/><w:szCs w:val="19"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:rPrDefault>` +
  `<w:pPrDefault><w:pPr><w:spacing w:after="50" w:line="280" w:lineRule="exact"/></w:pPr></w:pPrDefault></w:docDefaults>` +
  `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
  heading(1, 32, 0, 80, "12355B") + heading(2, 24, 160, 60, "12355B") + heading(3, 22, 200, 60, "1F2933") +
  `<w:style w:type="paragraph" w:styleId="ListBullet"><w:name w:val="List Bullet"/><w:basedOn w:val="Normal"/><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr><w:spacing w:after="30"/></w:pPr></w:style>` +
  `<w:style w:type="paragraph" w:customStyle="1" w:styleId="Cell"><w:name w:val="Cell"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="0" w:line="220" w:lineRule="exact"/></w:pPr><w:rPr><w:sz w:val="17"/><w:szCs w:val="17"/></w:rPr></w:style></w:styles>`;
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
    `<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="850" w:right="794" w:bottom="907" w:left="794" w:header="567" w:footer="454" w:gutter="0"/></w:sectPr></w:body></w:document>`;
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
