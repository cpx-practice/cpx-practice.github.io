// 연습 모드 "힌트" — 지금까지의 대화를 채점 규칙(scoring.js CHECKS)과 같은 표현 기준으로 보고, 아직 다루지 않은 "영역"만 알려 준다.
// 무엇을 물을지(구체적 질문)나 진단은 말하지 않는다 — 막혔을 때 면담 순서를 되찾게 하는 정도. AI 를 부르지 않는다.
// 시험 모드·모의고사에서는 단추를 숨긴다(interview.js). 화면을 모르는 순수 함수라 노드에서 검증한다(test/hint1219.test.mjs).
import { CHECKS, CUE, PAREN_EXAM, abnormalVitals, acuteOnset, redFlagHits } from "./scoring.js";

const MAX_ITEMS = 3;
const QUESTION = /\?|요\s*$|까\s*$|세요|나요|어요|에요/;
const PMH_PARTS = [
  ["과거 병력", /(과거|병력|앓|질환|지병|진단\s*받|수술|입원)/],
  ["복용 약", /(약(은|을|이|도|\s*(있|드시|먹|복용))|복용|드시는\s*약|먹는\s*약)/],
  ["가족력", /(가족|집안|부모|형제|어머니|아버지)/],
  ["술·담배", /(술|음주|담배|흡연)/],
  ["직업·생활", /(직업|하시는\s*일|무슨\s*일|회사|생활|스트레스|운동)/],
];
// 체중 등 전신 증상을 묻지 않아도 깎지 않는 주제 — scoring.js 의 NO_SYSTEMIC_TOPICS 와 같아야 한다(테스트가 원문을 읽어 맞춰 본다).
// scoring.js 는 워커 사본과 한 글자도 달라선 안 돼 export 를 늘리지 않고 여기 옮겨 적었다.
export const NO_SYSTEMIC = new Set([
  "가정폭력", "성폭력", "자살", "물질오남용", "음주 상담", "금연 상담", "예방접종", "산전 진찰",
  "성장 지연", "발달 지연", "나쁜 소식 전하기", "의식장애",
]);
const PLAN = /(검사|치료|처방|입원|약을|약\s*드|수술|의뢰|진단(은|이|으로)|가능성|의심|생각됩니다|보입니다)/;
const FEASIBLE = "검사·치료를 지금 받을 수 있는지 확인";

/**
 * history: [{role, text}] — 지금까지의 대화. opts.redFlagQs: 이 주제의 위험 신호 질문, opts.badNews: 나쁜 소식 전하기,
 * opts.noPE: 진찰이 없는 주제, opts.vitals·opts.age: 지시문의 활력징후와 나이(벗어난 값을 안 다뤘는지 볼 때), opts.topic: 주제 이름(전신 증상 예외 주제를 가릴 때만 쓴다 — 화면에는 내지 않는다). 돌려주는 값: { items: [아직 안 다룬 영역…] (최대 3개), done: 더 짚을 것이 없으면 true }.
 */
export function interviewHint(history, opts = {}) {
  const turns = (Array.isArray(history) ? history : []).filter((h) => h.role === "user").map((h) => String(h.text || ""));
  const said = turns.filter((t) => !CUE.test(t)).map((t) => t.replace(/\([^)]*\)/g, " ").trim()).filter(Boolean);
  const has = (re, list = said) => list.some((t) => re.test(t));
  const items = [];
  const add = (cond, text) => {
    if (cond && items.length < MAX_ITEMS) items.push(text);
  };

  if (opts.badNews) {
    add(!has(CHECKS.idCheckBadNews), "환자 확인(성함·생년월일)과 함께 온 사람");
    add(!has(CHECKS.iceIdeaBadNews), "지금 알고 계신 것 묻기");
    add(!has(CHECKS.iceExpectBadNews), "어디까지 자세히 듣고 싶은지 묻기");
    add(!has(/(안타깝|유감|좋지\s*않|나쁜\s*소식|말씀드리기\s*어렵)/), "소식 전하기 전 예고");
    add(!has(/(마음|힘드|놀라|당황|괜찮으세요|어떠세요|느끼)/), "감정 반응 살피고 공감하기");
    add(!has(/(치료|계획|다음|방법|앞으로|도와)/), "앞으로의 계획 함께 정하기");
    add(!has(/(궁금|질문|여쭤보실)/), "궁금한 점 있는지 묻기");
    return { items, done: !items.length };
  }

  const peStart = turns.findIndex((t) => CUE.test(t) && /진찰/.test(t) || PAREN_EXAM.test(t));
  const before = peStart >= 0 ? turns.slice(0, peStart).filter((t) => !CUE.test(t)) : said;
  const after = peStart >= 0 ? turns.slice(peStart).filter((t) => !CUE.test(t)) : [];

  if (peStart < 0) {
    const early = said.slice(0, 4);
    add(!has(CHECKS.selfIntro, early) || !has(CHECKS.idCheck, early), "자기소개와 환자 확인(성함·나이)");
    add(!has(CHECKS.openQ, early), "열린 질문으로 시작(어디가 불편해서 오셨는지)");
    const qs = before.filter((t) => QUESTION.test(t) && !/^(안녕하세요|안녕하십니까)[.!,\s]*$/.test(t));
    add(qs.length <= 5, "현병력(언제부터·어디·어떻게·얼마나·악화/완화·동반 증상)");
    const flags = Array.isArray(opts.redFlagQs) && opts.redFlagQs.length ? redFlagHits(opts.redFlagQs, before) : null;
    add(flags !== null && (flags === 0 || (flags <= 2 && new Set(opts.redFlagQs).size >= 10)), "위험 신호·감별을 가르는 질문");
    add(!NO_SYSTEMIC.has(String(opts.topic || "").trim()) && !acuteOnset(history || []) && !has(CHECKS.weight, before), "전신 증상(체중 변화·열·식은땀)");
    const missPmh = PMH_PARTS.filter(([, re]) => !has(re, before)).map(([n]) => n);
    add(missPmh.length >= 2, `과거력 등(${missPmh.slice(0, 3).join("·")})`);
    const ice = [
      ["생각", CHECKS.iceIdea],
      ["걱정", CHECKS.iceConcern],
      ["기대", CHECKS.iceExpect],
    ].filter(([, re]) => !has(re)).map(([n]) => n);
    add(ice.length > 0, `환자의 ${ice.join("·")}(ICE)`);
    add(!has(CHECKS.summary), "들은 내용 정리해 확인하기");
    add(!opts.noPE, "필요한 진찰로 넘어가기(진찰 단추)");
    if (opts.noPE) {
      add(!has(PLAN), "추정 진단과 검사·치료 계획 설명");
      add(has(PLAN) && !has(CHECKS.feasible), FEASIBLE);
      add(!has(CHECKS.safety), "악화 시 대처·다시 올 때 안내");
      add(!has(CHECKS.closing), "마무리 인사");
    }
    return { items, done: !items.length };
  }

  const acts = after.filter((t) => PAREN_EXAM.test(t) || CHECKS.examAct.test(t));
  add(!acts.length, "진찰 동의 구하고 필요한 진찰 하기");
  add(acts.length > 0 && !has(CHECKS.peSummary, after), "진찰 결과 알려 주기");
  add(!has(PLAN, after), "추정 진단과 검사·치료 계획 설명");
  // 채점(auditMarks)은 이 둘도 본다 — 힌트가 "다 다뤘습니다"라고 한 면담이 활력징후·Safety Netting 에서 깎였다(2026-12-22).
  add(has(PLAN, after) && !has(CHECKS.feasible, after), FEASIBLE);
  add(abnormalVitals(opts.vitals, opts.age).some(([, re]) => !has(re)), "지시문 활력징후 다시 보고 짚어 주기");
  add(!has(CHECKS.safety, after), "악화 시 대처·다시 올 때 안내");
  add(!has(/(궁금|질문|여쭤보실)/, after), "궁금한 점 있는지 묻기");
  add(!has(CHECKS.closing, after), "마무리 인사");
  return { items, done: !items.length };
}

/** 대화 칸에 띄울 한 줄. */
export function hintText(h) {
  if (!h || h.done) return "💡 큰 흐름은 다 다뤘습니다. 마쳤으면 \"평가\"를 눌러 주세요.";
  return `💡 아직 다루지 않은 부분: ${h.items.join(" · ")}`;
}
