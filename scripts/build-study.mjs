// 공부 탭 자료 만들기 — cpx-worker 의 카드(src/cases)와 주제별 채점표(refs/checklists)에서
// docs/study/index.json 과 docs/study/<카드>.json 을 만든다. 면담 서버를 거치지 않는 정적 파일이다.
//
//   node scripts/build-study.mjs            (cpx-tracker 폴더에서)
//
// 카드를 고치면 다시 돌려 docs/study 를 갱신한 뒤 배포한다. 같은 입력이면 같은 출력이 나온다(무작위 없음).
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
// 카드와 채점표는 cpx-worker 저장소에 있다 (예전에는 cpx-plugin).
const WORKER = join(here, "..", "..", "cpx-worker");
const CASES = join(WORKER, "src", "cases");
const REFS = join(WORKER, "refs");
const OUT = join(here, "..", "docs", "study");
// --check: 파일을 쓰지 않고, docs/study 가 지금 원본(워커의 카드·채점표, study-guides)으로 만든 것과 같은지만 본다.
// 사이트 빌드가 옆 저장소(cpx-worker)를 읽어서, 워커를 고친 뒤 다시 빌드하지 않으면 공부 자료가 어긋난다(2026-11-30 점검).
const CHECK = process.argv.includes("--check");
const stale = [];
const write = (path, text) => {
  if (!CHECK) return writeFileSync(path, text);
  const old = existsSync(path) ? readFileSync(path, "utf8") : null;
  if (old !== text) stale.push(path.split(/[\/]/).pop());
};
// 사람이 쓴 면담 가이드(질문 흐름·감별 비교표). 카드에서 자동으로 못 만드는 부분이라 따로 둔다. 있는 주제만 붙는다.
const GUIDES = join(here, "..", "study-guides");

const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const index = read(join(CASES, "index.json"));

// ---------------------------------------------------------------- 문장 손질

// 인물 카드에서 채워지는 슬롯 (sampleCase.js 의 auto 와 같은 이름). 공부 자료에는 특정 인물이 없으므로
// 성별에 따라 갈리는 말은 둘 다, 음주·흡연은 시나리오 제약이 말해 주는 만큼만 적는다.
const ALCOHOL = { heavy: "술을 많이 마셔요.", drinker: "술을 마셔요.", social: "술은 가끔 조금 마셔요.", notHeavy: "술은 많이 마시지 않아요.", never: "술은 안 마셔요." };
const SMOKING = { heavy: "담배를 오래 많이 피웠어요.", current: "담배를 피워요.", ever: "담배를 피워요(또는 예전에 피웠어요).", notCurrent: "지금은 담배를 안 피워요.", never: "담배는 안 피워요." };
// 시나리오가 requiredRisk 로 흡연·음주를 꼭 넣는 경우(워커 sampleCase.js drawPerson 과 같은 규칙).
// 예전에는 constraints.smoking·alcohol 만 봐서, 흡연이 필수인 COPD·방광암 환자도 "흡연력은 환자마다 다름"으로 나왔다(2026-12-13 검토).
const HABIT_RISK = { 흡연: "smoke", smoking: "smoke", "흡연:heavy": "smokeHeavy", "smoking:heavy": "smokeHeavy", 음주: "drink", alcohol: "drink", 과음: "drinkHeavy" };
function forcedHabits(c) {
  const req = c?.requiredRisk || [];
  const need = parseInt(c?.requiredRiskMin ?? 0, 10);
  const habits = req.filter((r) => HABIT_RISK[r]);
  // 워커는 [흡연·음주 각각, 지병 묶음 하나] 가운데 need 개를 뽑는다. 모두 뽑힐 때만 확실하다.
  const pool = habits.length + (req.length > habits.length ? 1 : 0);
  return new Set(need && need >= pool ? habits.map((r) => HABIT_RISK[r]) : []);
}
function personaSlots(c) {
  const forced = forcedHabits(c);
  // 카드가 정한 문구(smokingLabel·alcoholLabel)가 있으면 워커 smokingSay·alcoholSay 와 같은 말로 쓴다.
  const alc = c?.alcoholLabel;
  const alcoholLabelSay = (verb) => `술은 ${alc}${alc.endsWith("이상") ? "" : " 정도"} ${verb}.`;
  const alcohol =
    ALCOHOL[c?.alcohol] || (forced.has("drinkHeavy") && ALCOHOL.heavy) || (forced.has("drink") && ALCOHOL.drinker) || "(음주량은 환자마다 다름)";
  const smoking =
    SMOKING[c?.smoking] || (forced.has("smokeHeavy") && SMOKING.current) || (forced.has("smoke") && SMOKING.ever) || "(흡연력은 환자마다 다름)";
  return {
    olderBro: "오빠(형)",
    olderSis: "누나(언니)",
    spouse: "남편(아내)",
    inlaws: "처가(시댁)",
    alcoholSay: alc ? alcoholLabelSay("마셔요") : alcohol,
    // 보호자가 환자를 두고 하는 말(높임) — 워커 alcoholSayHon 처럼 "드세요".
    alcoholSayHon: alc ? alcoholLabelSay("드세요") : alcohol.replace(/마셔요/, "드세요").replace(/마시지 않아요/, "드시지 않아요"),
    smokingSay: c?.smokingLabel ? `담배는 ${c.smokingLabel} 피워요.` : smoking,
  };
}

// 슬롯은 면담마다 다르게 뽑힌다. 예전에는 첫 번째 변주로 채워 "12시간 전"처럼 한 값이 확정인 듯 보였다(2026-11-23).
// 숫자 변주는 범위("12~24"), 짧은 말 변주는 "A / B", 긴 문장 변주는 첫 예시 뒤에 "(환자마다 다름)"을 붙인다.
// 변주 값 안에 다시 인물 슬롯이 들어 있는 경우가 있어(예: deceased → "{{spouse}}") 남은 것이 없을 때까지 몇 번 채운다.
function fill(text, vars) {
  let t = String(text ?? "");
  for (let i = 0; i < 3 && /\{\{\w+\}\}/.test(t); i++) t = fillOnce(t, vars);
  // 슬롯 둘이 붙어 있으면 "(환자마다 다름)3주 전"처럼 붙어 나온다. 조사(을·를·으로…)가 이어지는 경우만 붙여 둔다.
  return t.replace(/\((환자마다 다름|없는 환자도 있음)\)(?=[^\s.,)·을를이가은는으로에의과와도])/g, "($1) ").replace(/ {2,}/g, " ");
}
function slotText(v) {
  if (v && typeof v === "object" && !Array.isArray(v)) return String(v.text ?? v.label ?? "…");
  return String(v);
}
function fillOnce(text, vars) {
  return String(text ?? "").replace(/\{\{(\w+)\}\}/g, (_, k) => {
    const v = vars?.[k];
    if (v == null) return "(환자마다 다름)";
    if (!Array.isArray(v)) return slotText(v);
    // 변주 값이 인물 슬롯이면(deceased → "{{spouse}}") 먼저 풀어야 짧은 말 변주로 보고 "남편(아내) / 어머니"로 나란히 적는다.
    const vals = [...new Set(v.map((x) => slotText(x).replace(/\{\{(\w+)\}\}/g, (m, key) => (typeof vars[key] === "string" ? vars[key] : m))))];
    if (vals.length === 1) return vals[0];
    // 빈 값이 섞인 변주(예: 열성 경련 병력이 있거나 없거나)는 있는 쪽을 보여 주고 없는 환자도 있다고 적는다.
    // 예전에는 첫 값(빈 문자열)만 써서 "(환자마다 다름) (환자마다 다름)"처럼 내용 없이 나왔다(2026-12-13 검토).
    const some = vals.filter((x) => x.trim());
    if (some.length < vals.length) {
      if (!some.length) return "";
      const body = some.length === 1 || some.every((x) => x.length <= 12) ? some.join(" / ") : some[0];
      return `${body.trim()} (없는 환자도 있음) `;
    }
    const nums = vals.map(Number);
    if (nums.every((n) => Number.isFinite(n))) return `${Math.min(...nums)}~${Math.max(...nums)}`;
    if (vals.every((x) => x.length <= 12 && !/\{\{/.test(x))) return vals.join(" / ");
    return `${vals[0]} (환자마다 다름)`;
  });
}

// 카드 작성자가 모델에게 남긴 지시문은 학생이 읽을 글이 아니다.
// "반드시"·"필수"는 넣지 않는다 — "관계만 하면 반드시 비쳐요"(자궁경부암) 같은 환자 말이 통째로 지워졌다(2026-12-23 검수).
const DIRECTIVE = /인물 카드|덮어쓴다|변주|채점표 필수 칸|모델|프롬프트|슬롯|그대로 쓴다|로 읽는다|맞춘다|채운다/;
function clean(text) {
  return String(text ?? "")
    .split(/(?<=[.。])\s+/)
    .filter((s) => s.trim() && !DIRECTIVE.test(s))
    .join(" ")
    .replace(/\s*\([^()]*(?:맞춘다|뽑은|슬롯|채운다|작성자|모델이)[^()]*\)/g, "")
    .trim();
}

const EMPTY = /^(없음|없다|해당 없음|특이 병력 없음|특이사항 없음|특이 사항 없음|특별히 없음|-|…)\.?$/;
const nonEmpty = (s) => s && !EMPTY.test(s.trim());

// 진찰 소견 가운데 "이상이 있는 것"만 단서로 뽑는다. 정상·음성 소견은 감별에 덜 중요하고 양이 많다.
const NORMAL = /^(정상|특이\s*소견\s*없|없음|없다|음성|만져지지 않는다|들리지 않는다)|(?:정상|없음|없다|없고|음성|특이소견 없음)\.?$/;
// 끝이 "없다"로 끝나도 앞에 이상 소견이 있으면(… 통증이 있고 반대쪽은 없다) 정상으로 보지 않는다.
const ABNORMAL = /(?:있(?:고|다|으며|는데|음)|떨어지|감소|저하|항진|커져 있(?!지)|부어 있(?!지)|약하(?!지)|둔하(?!지)|창백하다|확장되어 있(?!지))(?!\s*(?:없|않))/;
// 절마다 본다 — "한쪽에 압통성 종괴, 반대쪽은 정상"처럼 정상으로 끝나는 이상 소견이 통째로 빠졌다(2026-12-23 검수).
const OK_CLAUSE = /^(?!.*(?:이차성징|가리키기|노란빛)).*(?:없|않|못 (?:듣|느)|정상|음성|대칭|깨끗|부드럽|맑|명료|규칙적|잘 (?:만져|들리)|양호|일치|맞(?:다|고|으며)|협조|유지|통과|보존|투명|평탄|매끈|논리적|50 백분위수)/;
const clauses = (t) => t.split(/(?<=[.。])\s+|\s\/\s|,\s+|(?<=(?:으나|지만|고|며|는데))\s+/).map((x) => x.trim()).filter(Boolean);
const isNormal = (t) => NORMAL.test(t) && !ABNORMAL.test(t) && clauses(t).every((c) => OK_CLAUSE.test(c));
const SKIP_FINDING = /동의|설명|전신 외관/;
// 신체계측은 BMI 가 정상 범위를 벗어날 때만 단서로 보여 준다.
const bmiOf = (t) => Number((String(t).match(/BMI\s*(\d+(?:\.\d+)?)|체질량지수\s*(\d+(?:\.\d+)?)/) || []).slice(1).find(Boolean));
// 확률 소견({p, detected, notDetected})은 환자에 따라 있을 수도 없을 수도 있다 — 있을 때 소견 뒤에 ± 를 붙인다.
function findingText(v) {
  if (v && typeof v === "object") return v.detected != null ? `${v.detected} ±` : v.text ?? "";
  return v;
}

// 활력징후는 카드에 범위로 있고 면담마다 그 안에서 뽑힌다 — 가운데값 하나("약 109회/분") 대신 범위를 보여 준다.
function vitalClues(v) {
  if (!v) return [];
  const mid = (r) => (Array.isArray(r) ? (Number(r[0]) + Number(r[1])) / 2 : Number(r));
  const span = (r, d = 0) => {
    const f = (n) => (d ? Math.round(Number(n) * 10) / 10 : Math.round(Number(n)));
    return Array.isArray(r) && Number(r[0]) !== Number(r[1]) ? `${f(r[0])}~${f(r[1])}` : `${f(Array.isArray(r) ? r[0] : r)}`;
  };
  // 범위 전체가 기준을 넘으면 "빈맥", 일부만 넘으면(정상에 걸치면) "빈맥 가능"으로 쓴다.
  const lo = (r) => Number(Array.isArray(r) ? Math.min(...r.map(Number)) : r);
  const hi = (r) => Number(Array.isArray(r) ? Math.max(...r.map(Number)) : r);
  const out = [];
  const add = (name, all, text) => out.push(`${name}${all ? "" : " 가능"} (${text})`);
  const t = mid(v.temp), sbp = mid(v.sbp), hr = mid(v.hr), rr = mid(v.rr), spo2 = mid(v.spo2);
  if (t >= 37.8) add("발열", lo(v.temp) >= 37.8, `체온 ${span(v.temp, 1)}℃`);
  if (sbp && sbp < 100) add("저혈압", hi(v.sbp) < 100, `수축기 ${span(v.sbp)} mmHg`);
  if (sbp >= 150 || (sbp >= 138 && hi(v.sbp) >= 145)) add("혈압 상승", lo(v.sbp) >= 140, `수축기 ${span(v.sbp)} mmHg`);
  if (hr > 100) add("빈맥", lo(v.hr) > 100, `맥박 ${span(v.hr)}회/분`);
  if (hr && hr < 55) add("서맥", hi(v.hr) < 60, `맥박 ${span(v.hr)}회/분`);
  if (rr > 22) add("빈호흡", lo(v.rr) > 20, `호흡 ${span(v.rr)}회/분`);
  if (spo2 && spo2 < 94) add("산소포화도 저하", hi(v.spo2) < 95, `${span(v.spo2)}%`);
  return out;
}

function who(c) {
  const [lo, hi] = c?.ageRange || [];
  const sex = c?.sex === "male" ? "남성" : c?.sex === "female" ? "여성" : "남녀";
  if (lo == null) return sex;
  return lo === hi ? `${lo}세 ${sex}` : `${lo}~${hi}세 ${sex}`;
}

const HPI_LABEL = { onset: "발병", character: "양상", location: "위치", radiation: "방사", aggravating: "악화 요인", relieving: "완화 요인", course: "경과", timing: "시간 양상" };

function scenarioClues(s) {
  const vars = { ...personaSlots(s.constraints), ...(s.variations || {}) };
  const f = (x) => clean(fill(x, vars));
  const hpi = [];
  for (const [k, label] of Object.entries(HPI_LABEL)) {
    const t = f(s.hpi?.[k]);
    if (nonEmpty(t)) hpi.push({ label, text: t });
  }
  // 나쁜 소식 전하기(12) — 증상 대신 상황·환자가 아는 것·전할 소식과 꼭 전할 것·하면 안 되는 말이 단서다.
  if (s.news) {
    const listOf = (v) => (Array.isArray(v) ? v.map(f).filter(nonEmpty).join(" / ") : f(v));
    const add = (label, text) => nonEmpty(text) && hpi.push({ label, text });
    add("상황", f(s.context?.["경과"]));
    add("면담 대상", f(s._role));
    add("동행", f(s.context?.["동행"] || s.companion));
    add("이미 아는 것", listOf(s.awareness?.knows));
    add("전할 소식", f(s.news.content));
    add("꼭 전할 것", listOf(s.news.mustConvey));
    add("하면 안 되는 말", listOf(s.news.mustNotSay));
    add("예상 반응", listOf(s.reactionStages).replace(/ \/ /g, " → "));
    add("환자가 묻는 질문", listOf(s.questionsPatientAsks));
  }
  const pos = (s.assoc?.positive || []).map(f).filter(nonEmpty);
  const neg = (s.assoc?.negative || []).map(f).filter(nonEmpty).slice(0, 6);
  const history = [];
  const pmh = f(s.pmh), meds = f(s.meds), fh = f(s.fh);
  if (s.news) {
    /* 나쁜 소식 전하기는 병력 문진이 아니라 과거력·약을 단서로 보여 주지 않는다 */
  } else if (nonEmpty(pmh)) history.push({ label: "과거력", text: pmh });
  if (!s.news && nonEmpty(meds)) history.push({ label: "약", text: meds });
  if (!s.news && nonEmpty(fh)) history.push({ label: "가족력", text: fh });
  const risk = (s.constraints?.requiredRisk || []).filter(Boolean);
  if (!s.news && risk.length) history.push({ label: "위험인자", text: risk.join(", ") });
  const pe = [];
  for (const [k, v] of Object.entries(s.pe?.findings || {})) {
    if (SKIP_FINDING.test(k)) continue;
    const t = f(findingText(v));
    if (!t || isNormal(t.trim())) continue;
    if (/신체계측/.test(k)) {
      const bmi = bmiOf(t);
      if (!(bmi && (bmi < 18.5 || bmi >= 25))) continue;
    }
    pe.push({ label: k, text: t });
  }
  // 진찰 때 지킬 점 — 카드의 studyNotes(학생용 요점). 진찰 소견에 섞으면 AI 환자가 정답을 읽어 줘서
  // 워커는 소견에서 뺐고(2026-12-06, 02-2), 공부 자료에는 남겨야 해서 따로 둔 칸이다(2026-12-07). 면담 프롬프트에는 안 들어간다.
  const peNotes = Object.entries(s.studyNotes || {})
    .map(([k, v]) => ({ label: k, text: f(v) }))
    .filter((n) => nonEmpty(n.text));
  // 놓치면 안 되는 질문 — 답이 "있다" 쪽인 Red flag (없다·아니다로 시작하는 답은 뺀다)
  const flags = [];
  for (const [q, a] of Object.entries(s.redFlags || {})) {
    const ans = f(a);
    if (!ans || /^(아뇨|아니|없|그런 (건|적)|안 (?:해|먹|피|마|가|그)|전혀)/.test(ans.trim())) continue;
    flags.push({ q: f(q), a: ans });
  }
  return {
    id: s.id,
    dx: f(s.dx || s.situation || s.id),
    who: who(s.constraints),
    opening: f(Array.isArray(s.opening) ? s.opening[0] : s.opening),
    hpi,
    positive: pos,
    negative: neg,
    flags,
    history,
    vitals: vitalClues(s.pe?.vitals),
    pe,
    ...(peNotes.length ? { peNotes } : {}),
  };
}

// ---------------------------------------------------------------- 채점표를 학생용으로

// 채점표 원본은 채점에 그대로 쓰이므로 건드리지 않고, 공부 화면에 보일 사본만 손질한다.
// 채점자를 위한 설명(공통 배점표의 어느 칸을 대신하는지, SKILL.md 규칙 이름, 시나리오 ID)은 학생에게 뜻이 없다.
// 사람 이름이 붙은 징후는 학생 화면에서 한글로 적는다 — 감별표에 영문과 한글이 섞여 보였다(2026-11-30 점검). 카드 원본은 그대로.
const EPONYMS = [
  ["McBurney", "맥버니"], ["Murphy", "머피"], ["Rovsing", "롭싱"], ["Kernig", "케르니그"], ["Brudzinski", "브루진스키"],
  ["Romberg", "롬베르크"], ["Tanner", "태너"], ["Courvoisier", "쿠르부아지에"], ["McMurray", "맥머리"], ["Lachman", "라흐만"], ["Koplik", "코플릭"],
];
const unifyTerms = (json) =>
  EPONYMS.reduce((s, [en, ko]) => s.replace(new RegExp(`\\b${en}\\b`, "g"), ko), json.replace(/갑상선/g, "갑상샘"));

// 채점표의 "(시나리오 ID)"를 진단명으로 바꿀 때, 바로 앞에 이미 그 이름이 있으면 괄호를 뺀다.
// 예전에는 "중추성 요붕증(중추성 요붕증)", "알코올(알코올사용장애에 동반된 우울 (물질 유발 기분 변화))"처럼 같은 말이 겹쳤다(2026-12-22 검수).
const bareDx = (dx) => String(dx || "").replace(/\s*\([^()]*\)\s*$/, "");
function namedAlready(before, dx) {
  const label = (/([가-힣A-Za-z0-9·\-]+(?: [가-힣A-Za-z0-9·\-]+)*)$/.exec(before) || [])[1] || "";
  const last = label.split(" ").pop();
  const norm = (t) => t.replace(/[\s·\-]/g, "");
  return !!last && (norm(label).endsWith(norm(bareDx(dx))) || (last.length >= 2 && norm(dx).includes(norm(last))));
}

function studentChecklist(md, scenarios) {
  const names = Object.fromEntries(scenarios.map((s) => [s.id, s.dx]));
  let t = String(md || "").replace(/\r\n?/g, "\n");
  const start = t.search(/^## /m);
  if (start > 0) t = t.slice(start); // 맨 앞의 채점자용 안내문
  return t
    .replace(/^## 치명적 오류.*$/m, "## 이렇게 하면 점수와 관계없이 '미흡'")
    .replace(/^이번 시나리오에서 아래 중 하나라도[^\n]*\n/m, "")
    .replace(/^(\s*-\s*)치명:\s*/gm, "$1")
    .replace(/\s*—\s*판정은 SKILL\.md[^\n]*/g, "") // 채점 세부 규칙 안내
    .replace(/\s*—\s*topics\.md[^\n(]*/g, " ") // "— topics.md PE 초점 참고"
    .replace(/\s*\(topics\.md 기준\)/g, "")
    .replace(/\(케이스에 따라[^)\n]*배점\)/g, "")
    // 채점 방법을 설명하는 문단(목록·제목이 아닌 줄)에 내부 파일·신호어가 나오면 통째로 뺀다.
    .split("\n")
    .filter((line) => /^\s*(#|-|\||\d+\.)|^\s{2,}\S/.test(line) || !/SKILL\.md|topics\.md|checklist\.md|채점한다|신호/.test(line))
    .join("\n")
    .replace(/\s*\((?:I|II)-?\d*\s*대체[^)]*\)/g, "") // "(I-6 대체, 병력청취 소계에 합산)"
    .replace(/\s*—?\s*공통 I-\d+\s*의[^.\n]*칸을 대신한다\.?/g, "")
    .replace(/\(([a-z]{2,}-[a-z0-9-]+(?:,\s*[a-z]{2,}-[a-z0-9-]+)*)\)/g, (m, list, at, all) => {
      const ids = list.split(/,\s*/);
      if (ids.length === 1 && names[ids[0]] && namedAlready(all.slice(Math.max(0, at - 40), at).split("\n").pop(), names[ids[0]])) return "";
      return "(" + ids.map((id) => (names[id] ? bareDx(names[id]) : id)).join(", ") + ")";
    })
    .replace(/\b([a-z]{2,}-[a-z0-9-]+)\b/g, (m) => names[m] || m)
    .replace(/^(\s*)- \[[ xX]\] /gm, "$1- ");
}

// ---------------------------------------------------------------- 만들기

mkdirSync(OUT, { recursive: true });
// 진찰 방법 카드 — 기본 임상술기 지침(협회 허가)을 바탕으로 사람이 정리한 진찰 순서. 여러 주제가 같은 진찰을 나눠 쓰므로
// 한 파일(study/exams.json)로 두고, 주제 자료에는 쓰는 카드의 key 만 넣는다.
const EXAMS_PATH = join(GUIDES, "exams.json");
const exams = existsSync(EXAMS_PATH) ? read(EXAMS_PATH).exams || [] : [];
const examsOf = (key) => exams.filter((e) => (e.topics || []).includes(key)).map((e) => e.key);
if (exams.length) write(join(OUT, "exams.json"), unifyTerms(JSON.stringify({ exams }, null, 1)));
const list = [];
const topics = Object.entries(index.topics).sort((a, b) => a[1].file.localeCompare(b[1].file, "en", { numeric: true }));
for (const [name, t] of topics) {
  if (t._procedureCase) continue; // 웹 면담이 다루지 않는 술기 (나쁜 소식 전하기는 2026-12-03 부터 포함)
  const data = read(join(CASES, t.file));
  const key = t.file.replace(/\.json$/, "");
  const mdPath = join(REFS, "checklists", key + ".md");
  // 주제 전용 채점표가 없으면(예방접종·상담 주제 등) 공통 채점표를 보여 준다. 실제 평가도 그 표로 한다.
  const own = existsSync(mdPath);
  const rawChecklist = readFileSync(own ? mdPath : join(REFS, "checklist.md"), "utf8");
  const scenarios = (data.scenarios || []).map(scenarioClues);
  const checklist = studentChecklist(rawChecklist, scenarios);
  const guidePath = join(GUIDES, key + ".json");
  const guide = existsSync(guidePath) ? read(guidePath) : null;
  if (guide) {
    // 가이드의 비교표 진단명이 카드와 어긋나면(카드를 고친 뒤 가이드를 안 고친 경우) 알린다.
    const dxs = new Set(scenarios.map((s) => s.dx));
    const stale = (guide.compare?.rows || []).filter((r) => !dxs.has(r.dx)).map((r) => r.dx);
    if (stale.length) console.log(`!! ${key}: 가이드 비교표의 진단이 카드에 없음 — ${stale.join(", ")}`);
    // 진단별 검사·치료 표(plan)는 있는 주제만. 있으면 카드의 진단을 하나도 빠뜨리지 않아야 한다.
    if (guide.plan) {
      const has = new Set(guide.plan.map((r) => r.dx));
      const gone = [...dxs].filter((dx) => !has.has(dx));
      const extra = [...has].filter((dx) => !dxs.has(dx));
      if (gone.length || extra.length) console.log(`!! ${key}: 진단별 검사·치료 표가 카드와 다름 — 빠짐 ${gone.join(", ") || "없음"}, 남음 ${extra.join(", ") || "없음"}`);
    }
  }
  // 용어 통일 — 카드·가이드에 "갑상선"과 "갑상샘"이 섞여 있어 학생 화면에서는 표준 용어 "갑상샘"으로 맞춘다.
  write(join(OUT, key + ".json"), unifyTerms(JSON.stringify({ name, key, scenarios, checklist, commonChecklist: !own, guide, exams: examsOf(key) }, null, 1)));
  list.push({ name, key, count: scenarios.length, dx: scenarios.map((s) => s.dx), guide: !!guide });
}
write(join(OUT, "index.json"), unifyTerms(JSON.stringify({ topics: list }, null, 1)));
console.log(`공부 자료 ${list.length}개 주제, 시나리오 ${list.reduce((a, b) => a + b.count, 0)}개 → ${OUT}`);
if (exams.length) console.log(`진찰 방법 카드 ${exams.length}장`);
const unknown = exams.flatMap((e) => (e.topics || []).filter((k) => !list.some((x) => x.key === k)).map((k) => `${e.key}→${k}`));
if (unknown.length) console.log("!! 진찰 방법 카드가 가리키는 주제가 없음:", unknown.join(", "));
const leftover = readdirSync(OUT).filter((f) => f !== "index.json" && f !== "exams.json" && !list.some((x) => x.key + ".json" === f));
if (leftover.length) console.log("남은 옛 파일(지워도 됨):", leftover.join(", "));
if (CHECK) {
  if (stale.length) {
    console.log(`!! 공부 자료가 원본과 다름(${stale.length}개): ${stale.slice(0, 8).join(", ")} — node scripts/build-study.mjs 로 다시 만드세요`);
    process.exit(1);
  }
  console.log("공부 자료가 원본과 같다");
}
