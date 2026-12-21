// 놓친 항목 아래 "이렇게 물어보세요"(2026-12-22) — X·△ 를 받은 칸마다 공부 자료(study/*.json guide.script)의 질문 두세 개와
// 그 질문을 하는 이유를 골라 준다. AI 를 부르지 않고, 의학 내용은 공부 자료에 있는 것만 쓴다. 점수는 바꾸지 않는다.
// 화면을 모르는 순수 함수만 둔다(test/askExamples.test.mjs). 결과 창·기록 상세의 점수표(evalView.js)가 접힌 칸으로 그린다.
//
// 이미 물은 질문을 "물어보세요"로 내면 채점을 못 믿게 되므로, 학생 말과 낱말이 하나라도 겹치는 질문은 뺀다.
// 낱말 대조라 덜 물은 질문까지 빠질 수 있지만, 그때는 예시가 줄어들 뿐이다.
import { escapeHtml as esc } from "./markdown.js";
import { CHECKS, CUE } from "./scoring.js";

export const MAX_ASKS = 3;
const BAD_NEWS = "나쁜 소식 전하기";
// 채점 칸 → 면담 순서 가이드의 칸. 나쁜 소식 전하기는 공통 칸을 SPIKES 로 바꿔 채점한다(scoring.js BAD_NEWS_LABELS).
const CATS = { hpi: ["B", "C"], redflag: ["D"], pmh: ["E"] };
const BAD_CATS = { hpi: ["A", "B"], redflag: ["C"], pmh: ["D"], safety: ["E"] };

// 같은 뜻의 다른 말과 한 글자 낱말. 질문과 학생 말에 같은 줄이 함께 걸리면 물은 것으로 본다.
const SAME = [
  /언제|며칠|얼마나\s*(됐|되셨|오래)|몇\s*(시간|일|주|달|개월|년)/,
  /체중|몸무게|살이|살은|살\s*(빠|찌|쪘)/,
  /(^|[^가-힣])열(이|은|도|나|감|\s|,|·|\?|$)|발열|미열|고열|오한/,
  /(^|[^가-힣])술(은|을|도|\s|,|·|\?|$)|음주|소주|맥주/,
  /담배|흡연|피우/,
  /(^|[^가-힣])(약|약물)(은|을|이|도|으로|\s|,|·|\?|$)|복용|드시는\s*약|먹는\s*약|한약|진통제/,
  /가족|집안|부모|형제|어머니|아버지/,
  /임신/,
  /월경|생리/,
  /(^|[^가-힣])숨|호흡/,
  /구토|토하|토한|토했|메스꺼|메스껍|구역|울렁/,
  /대변|변비|설사|혈변|배변|(^|[^가-힣])변(은|이|에|을|\s)/,
  /소변|오줌/,
  /(^|[^가-힣])피(가|를|는|도)|출혈|혈뇨|혈변|토혈/,
  /(^|[^가-힣])잠(은|을|이|도)|수면|주무시/,
  /수술|입원/,
  /직업|하시는\s*일|무슨\s*일|회사/,
  /스트레스|우울|기분|힘든\s*일/,
  /어지러|어지럽|현기증|핑\s*돌/,
  /실신|쓰러|정신을\s*잃|의식/,
  /두통|머리가?\s*아/,
  /힘이?\s*빠|마비|저리|감각/,
  /다치|다쳤|부딪|넘어/,
  /어디가|어느\s*(쪽|부위)|부위|위치|짚어/,
  /퍼지|뻗치|옮겨/,
  /여행/,
  /예방\s*접종|백신/,
  /혈압/,
  /당뇨|혈당/,
  /심해지|악화|나빠지/,
  /예전|전에도|과거|이전에/,
];
// 어느 질문에나 나와 물었는지 가를 수 없는 말(앞 두 글자).
const COMMON = new Set(
  ("최근 혹시 지금 요즘 오늘 처음 그때 그런 그럼 이런 어떤 어떻 어디 언제 얼마 무엇 무슨 정도 다른 같은 같이 함께 계속 자주 조금 많이 갑자 점점 " +
    "있나 있으 있었 없나 없으 하나 하시 하셨 했나 해보 보셨 보신 받은 받으 받았 드시 드셨 되나 됐나 되셨 나나 나요 싶으 말씀 생각 증상 불편 " +
    "환자 선생 의사 진찰 검사 확인 때는 때도 평소 원래 하루 이틀 사이 이후 이전 전에 뒤에 그리 그래 아니 이거 저거 특별 느낌 경우 가지 정확 괜찮 좋아 새로 심하 심한 생겼 생기 시작 있다 가능").split(" ")
);
const TAIL = /(이나|에서|으로|하거나|거나|하나|한가|인가|하게|하면|으면|는지|은지|인지|인가요|나요|세요|는요|은요|는|은|이|가|을|를|에|도|나|요|고|면|의|와|과|로)$/;
function stems(text) {
  const out = new Set();
  for (const w of String(text || "").split(/[^가-힣]+/)) {
    const t = w.replace(TAIL, "");
    if (t.length >= 2 && !COMMON.has(t.slice(0, 2))) out.add(t.slice(0, 2));
  }
  return out;
}
// 한 글자 이름씨는 조사를 뗀 낱말째로 견준다("물은 하루에 얼마나" ↔ "물을 많이 드세요?").
const ONE = new Set("물 배 목 눈 귀 코 손 발 등 암 침 간 꿈 키 털 멍 혹 젖 땀 힘 일".split(" "));
function ones(text) {
  const out = new Set();
  for (const w of String(text || "").split(/[^가-힣]+/)) {
    const m = /^(.)(은|는|이|가|을|를|에|도|이나|에서|으로|과|와)?$/.exec(w);
    if (m && ONE.has(m[1])) out.add(m[1]);
  }
  return out;
}
const bare = (t) => String(t || "").replace(/\([^)]*\)/g, " ").replace(/["“”][^"“”]*["“”]/g, " ");

/** 학생 말 전체에서 이 질문을 이미 물었다고 볼 수 있는가. */
export function alreadyAsked(question, said) {
  if (!said) return false;
  const q = bare(question);
  if (SAME.some((re) => re.test(q) && re.test(said))) return true;
  if ([...stems(q)].some((s) => said.includes(s))) return true;
  const mine = ones(said);
  return [...ones(q)].some((c) => mine.has(c));
}

// "(여성)", "(폐경 연령)" 처럼 해당하는 환자에게만 묻는 질문 — 환자 정보로 맞는 것이 분명할 때만 낸다.
const FEMALE = /임신|월경|생리|폐경|피임|출산|유산|자궁|질\s*(출혈|분비)/;
const FEMALE_TOPICS = /월경|산전|질\s*분비|유방/;
export function fitsPatient(question, { sex = "", age = null, topic = "", female = null } = {}) {
  const cond = (/^\s*\(([^)]*)\)/.exec(question) || [])[1] || "";
  const isM = /남/.test(sex);
  const isF = !isM && (/여/.test(sex) || female === true || FEMALE_TOPICS.test(topic));
  const m = /\d+/.exec(String(age ?? "")); // 지시문의 나이는 63 이나 "63세" 로 온다
  const a = m ? Number(m[0]) : null;
  if (cond) {
    if (/가임기/.test(cond)) return isF && (a === null || (a >= 15 && a <= 50));
    if (/폐경/.test(cond)) return isF && a !== null && a >= 48;
    if (/남성/.test(cond)) return isM;
    if (!/여성/.test(cond) || !isF) return false;
  }
  if (FEMALE.test(question)) return isF && !(a !== null && /임신|피임|생리|월경/.test(question) && (a < 12 || a > 55));
  return true;
}

// 검사 계획을 이미 말했는가 — 말했으면 가이드의 계획 문장을 다시 권하지 않는다.
const PLAN = /(검사|촬영|초음파|심전도|내시경|CT|MRI|X-?ray|엑스레이)[^?\n]{0,50}(겠|할게|볼게|진행|필요|받으|합시다|하죠)/i;
// 나쁜 소식의 핵심을 이미 말했는가 — "위암으로 확인되었습니다"처럼. 말했으면 "검사 결과 ○○으로 확인되었습니다"를 다시 권하지 않는다.
const TOLD = /(암|종양|재수술|재발|전이|효과가\s*없|회복이?\s*(어렵|어려)|뇌사|사망)[^?\n]{0,30}(습니다|입니다|이에요|예요|했어요|됐어요)/;
const firstSentence = (t) => {
  const s = String(t || "").trim();
  const m = /^.*?[다요]\.(?=\s|$)/.exec(s);
  return (m ? m[0] : s).trim();
};
const cleanQ = (q) => String(q || "").replace(/^\s*\([^)]*\)\s*/, "").trim();

/**
 * study: 그 주제의 공부 자료. marks: {칸: O/△/X/N}. history: 대화([{role,text}]) — 없으면(친구 연습·전사 없는 기록) 이미 물었는지 가리지 못해 X 칸만 낸다.
 * patient: {sex, age}. evalText: 채점문 — 환자 성별을 모르는 옛 기록에서 임신·월경을 짚은 면담인지 볼 때만 쓴다.
 * 돌려주는 값: { [칸]: [{ q, why?, label? }] }. 낼 것이 없는 칸은 빠진다. label 이 있으면 q 는 말이 아니라 기준이다.
 */
export function askExamples({ study, topic = "", marks, history = null, patient = null, evalText = "" } = {}) {
  const script = study?.guide?.script;
  if (!Array.isArray(script) || !marks) return {};
  const name = String(topic || study.name || "").trim();
  const bad = name === BAD_NEWS;
  const cut = history ? history.findIndex((h) => h.role === "user" && /^\s*평가\s*$/.test(String(h.text || ""))) : -1;
  const turns = (history || [])
    .slice(0, cut >= 0 ? cut : undefined)
    .filter((h) => h.role === "user" && !CUE.test(String(h.text || "")))
    .map((h) => bare(h.text));
  const said = history ? ` ${turns.join(" \n ")} ` : "";
  const who = { sex: patient?.sex || "", age: patient?.age ?? null, topic: name, female: /임신|월경|생리/.test(evalText) || null };
  const inCats = (cats) => cats.flatMap((c) => script.filter((s) => s.cat === c).flatMap((s) => s.qs || []));
  const toAsk = (q) => ({ q: cleanQ(q.q), ...(q.hint ? { why: q.hint } : {}) });
  const missed = (k) => marks[k] === "X" || (marks[k] === "△" && !!history);
  const out = {};
  const put = (k, list) => {
    if (list.length) out[k] = list.slice(0, MAX_ASKS);
  };

  const cats = bad ? BAD_CATS : CATS;
  for (const k of Object.keys(cats)) {
    if (!missed(k)) continue;
    const list = inCats(cats[k])
      .filter((q) => (bad || fitsPatient(q.q, who)) && !alreadyAsked(q.q, said) && !(bad && /확인되었습니다/.test(q.q) && TOLD.test(said)))
      // 이 주제의 시나리오에 없는 진단을 묻는 질문(ext)은 뒤로, 응급을 가르는 질문은 앞으로. 나머지는 가이드 순서 그대로다.
      .map((q, i) => ({ q, i, rank: (q.ext ? 2 : 0) + (/응급|바로|위급|실명/.test(q.hint || "") ? 0 : 1) }))
      .sort((a, b) => (bad ? a.i - b.i : a.rank - b.rank || a.i - b.i));
    put(k, list.map((x) => toAsk(x.q)));
  }

  if (missed("intro") && !bad) {
    const a = inCats(["A"]).filter((q) => !/^\s*\(/.test(q.q));
    const early = turns.slice(0, 4).join(" \n ");
    const need = [];
    if (!CHECKS.selfIntro.test(early) || !CHECKS.idCheck.test(early)) need.push(a[0]);
    if (!CHECKS.openQ.test(early)) need.push(a[1]);
    put("intro", need.filter(Boolean).map(toAsk));
  }
  if (missed("ice")) {
    const f = bad
      ? [
          [CHECKS.iceIdeaBadNews, "지금까지 검사에 대해 어떻게 들으셨어요?", "환자의 생각"],
          [CHECKS.iceConcern, "지금 가장 걱정되시는 게 뭐예요?", "환자의 걱정"],
          [CHECKS.iceExpectBadNews, "결과를 어느 정도까지 자세히 듣고 싶으세요?", "환자의 기대"],
        ]
      : [
          [CHECKS.iceIdea, "어떤 병일 것 같다고 생각하셨어요?", "환자의 생각"],
          [CHECKS.iceConcern, "가장 걱정되시는 게 뭔가요?", "환자의 걱정"],
          [CHECKS.iceExpect, "오늘 어떤 도움을 받고 싶으세요?", "환자의 기대"],
        ];
    put("ice", f.filter(([re]) => !re.test(said)).map(([, q, why]) => ({ q, why })));
  }
  if (bad) return out;

  if (missed("safety")) {
    const list = [];
    const line = String(study.checklist || "").split("\n").find((l) => /^\s*-\s*(재방문|응급|안전 계획)[^—]*(기준|추적)[^—]*—/.test(l));
    if (line) list.push({ label: "다시 와야 할 때로 안내할 것", q: line.replace(/^[^—]*—\s*/, "").replace(/\s*\(\d+\)\s*$/, "").trim() });
    const g = inCats(["G"]).filter((q) => !/^\s*\(/.test(q.q));
    const plan = g.find((q) => /하겠습니다|합니다|받으시|해\s*보/.test(q.q) && !/정리해|소견이/.test(q.q));
    const planWhy = plan && plan.hint ? firstSentence(plan.hint) : "";
    if (plan && !(history && PLAN.test(said))) list.push({ q: cleanQ(plan.q), ...(planWhy && fitsPatient(planWhy.replace(/가임기/, "임신"), who) ? { why: planWhy } : {}) });
    const can = g.find((q) => /받으실 수 있으세요/.test(q.q));
    if (can && !CHECKS.feasible.test(said)) list.push(toAsk(can));
    put("safety", list);
  }
  if (missed("consent")) put("consent", [{ q: "진찰을 위해 불편하신 곳을 보고 눌러 보겠습니다. 해도 괜찮을까요? 아프시면 바로 말씀해 주세요.", why: "무엇을 할지 말하고 허락을 구한다." }]);
  if (missed("empathy")) put("empathy", [{ q: "많이 걱정되셨겠어요.", why: "환자가 힘들다고 말한 바로 다음에 감정을 말로 받아 준다." }]);
  if (missed("summary")) {
    const g = inCats(["G"]);
    const list = [];
    const sum = g.find((q) => /정리해/.test(q.q));
    const find = g.find((q) => /소견이 있/.test(q.q));
    if (sum && !CHECKS.summary.test(said)) list.push(toAsk(sum));
    if (find && marks.pe1 !== "N" && !CHECKS.peSummary.test(said) && !/진찰을?\s*보면/.test(said)) list.push(toAsk(find));
    put("summary", list);
  }
  if (missed("closing")) {
    const list = [];
    if (!/궁금|질문\s*(있|이)/.test(said)) list.push({ q: "더 궁금하신 점 있으세요?" });
    if (!CHECKS.closing.test(turns.slice(-2).join(" "))) list.push({ q: "오늘 말씀해 주셔서 감사합니다. 조심히 들어가세요." });
    put("closing", list);
  }
  return out;
}

const TELL = new Set(["safety", "consent", "empathy", "summary", "closing"]);
/** 점수표 한 칸 아래의 접힌 예시. 없으면 "". */
export function askHtml(list, key) {
  if (!list || !list.length) return "";
  const items = list
    .map((x) => (x.label ? `<li><b>${esc(x.label)}</b><span class="iv-ask-crit">${esc(x.q)}</span></li>` : `<li><q>${esc(x.q)}</q>${x.why ? `<span class="iv-ask-why">${esc(x.why)}</span>` : ""}</li>`))
    .join("");
  return `<details class="iv-ask"><summary>${TELL.has(key) ? "이렇게 말해 보세요" : "이렇게 물어보세요"}</summary><ul>${items}</ul></details>`;
}
