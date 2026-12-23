// 채점표 항목별 "내가 한 말" — 학생 발화 가운데 그 항목의 근거가 될 만한 말을 한두 개 골라 붙인다.
// 화면·Firestore 를 모르므로 노드에서 그대로 검증한다(test/evidence.test.mjs). 결과 창 점수표(evalView.js)가 쓴다.
//
// scoring.js auditMarks 가 점수를 낮출 때 쓰는 것과 같은 표현 기준(CHECKS)으로 찾는다. 점수는 바꾸지 않고 보여 주기만 한다.
// 표현으로 가려낼 수 없는 항목(라포·질문 순서·공감·언어사용)은 붙이지 않는다.
// 주호소&현병력은 질문이 많아 한두 개로는 근거가 되지 않으므로, 진찰 전 질문 수만 적는다.
import { CHECKS, CUE, PAREN_EXAM, isExamStart, redFlagHits } from "./scoring.js";

const MAX_QUOTES = 2;
const MAX_LEN = 70;
const VITALS = /(혈압|맥박|체온|호흡|활력|산소\s*포화|열\s*좀|열을\s*재)/;
const QUESTION = /\?|요\s*$|까\s*$|세요|나요|어요|에요/;

// 짧은 말은 통째로, 긴 말은 매칭된 문장만, 그 문장도 길면 매칭된 자리 앞뒤만 잘라 붙인다 — 표가 길어지지 않게.
function clip(text, re) {
  const t = String(text).replace(/\s+/g, " ").trim();
  if (t.length <= MAX_LEN) return t;
  const sentences = t.split(/(?<=[.?!。])\s+/);
  const hit = (re && sentences.find((s) => re.test(s))) || sentences[0] || t;
  if (hit.length <= MAX_LEN) return hit;
  const at = re ? Math.max(0, hit.search(re)) : 0;
  const from = Math.max(0, Math.min(at - 20, hit.length - (MAX_LEN - 2)));
  return (from > 0 ? "…" : "") + hit.slice(from, from + MAX_LEN - 2) + (from + MAX_LEN - 2 < hit.length ? "…" : "");
}

// list 는 [{ t: 말, h: 대화(history) 안 자리 }]. 돌려주는 값도 같은 꼴 — 인용을 누르면 대화의 그 줄로 가게 자리를 함께 넘긴다.
function pick(list, re, max = MAX_QUOTES) {
  const out = [];
  for (const x of list) {
    if (!re.test(x.t)) continue;
    const q = clip(x.t, re);
    if (!out.some((o) => o.t === q)) out.push({ t: q, h: x.h });
    if (out.length >= max) break;
  }
  return out;
}

const anyOf = (...res) => new RegExp(res.map((r) => r.source).join("|"));

/**
 * history: [{role, text}] — "평가" 직전까지의 대화. opts.redFlagQs: 이 주제의 위험 신호 질문, opts.badNews: 나쁜 소식 전하기 주제인지.
 * 돌려주는 값: { [marks 키]: { quotes: [학생 말…], at?: [그 말의 history 자리…], note?: "…" } }. 찾은 것이 없는 항목은 빠진다.
 * at 은 quotes 와 같은 순서다 — 결과 창·기록 상세에서 인용을 누르면 대화의 그 줄로 간다.
 */
export function itemEvidence(history, opts = {}) {
  if (!Array.isArray(history)) return {};
  const cut = history.findIndex((h) => h.role === "user" && /^\s*평가\s*$/.test(String(h.text || "")));
  const upto = cut >= 0 ? cut : history.length;
  // 학생 말만, 대화 안 자리(h)와 함께. at 으로 돌려줘 결과 창·기록 상세에서 그 줄로 갈 수 있게 한다.
  const turns = [];
  for (let h = 0; h < upto; h++) if (history[h]?.role === "user") turns.push({ h, text: String(history[h].text || "") });
  // 괄호 안(진찰 동작 지문)은 말이 아니라서 문진 항목 근거에서는 뺀다.
  const plain = (t) => t.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  const said = turns.map((x, i) => ({ i, h: x.h, raw: x.text, t: plain(x.text) })).filter((x) => !CUE.test(x.raw) && x.t);
  const peStart = turns.findIndex((x) => isExamStart(x.text));
  let lastAct = -1;
  turns.forEach((x, i) => {
    const t = x.text;
    if (peStart >= 0 && i >= peStart && !CUE.test(t) && (PAREN_EXAM.test(t) || CHECKS.examAct.test(t))) lastAct = i;
  });
  const tp = (x) => ({ t: x.t, h: x.h });
  const before = said.filter((x) => peStart < 0 || x.i < peStart).map(tp);
  const pe = peStart < 0 ? [] : said.filter((x) => x.i >= peStart && x.i <= lastAct).map((x) => ({ t: x.raw.replace(/\s+/g, " ").trim(), h: x.h }));
  const after = said.filter((x) => peStart < 0 ? false : x.i > Math.max(peStart, lastAct)).map(tp);
  const all = said.map(tp);

  const ev = {};
  const put = (key, picked, note) => {
    if (!picked.length && !note) return;
    const e = { quotes: picked.map((p) => p.t) };
    if (picked.length) e.at = picked.map((p) => p.h);
    if (note) e.note = note;
    ev[key] = e;
  };
  const whole = (x) => ({ t: clip(x.t), h: x.h });

  put("intro", pick(all.slice(0, 4), anyOf(CHECKS.selfIntro, CHECKS.openQ, CHECKS.idCheck)));
  put("summary", pick(all, anyOf(CHECKS.summary, CHECKS.peSummary)));
  put("closing", pick(all.slice(-3).reverse(), CHECKS.closing, 1));

  if (!opts.badNews) {
    const qs = before.filter((x) => QUESTION.test(x.t) && !/^(안녕하세요|안녕하십니까)[.!,\s]*$/.test(x.t));
    if (qs.length) put("hpi", [], `${peStart >= 0 ? "진찰 전" : "면담 중"} 질문 ${qs.length}개`);
    put("ice", pick(all, anyOf(CHECKS.iceIdea, CHECKS.iceConcern, CHECKS.iceExpect)));
    const flags = Array.isArray(opts.redFlagQs) && opts.redFlagQs.length ? before.filter((x) => !CHECKS.selfIntro.test(x.t) && !CHECKS.idCheck.test(x.t) && !CHECKS.openQ.test(x.t) && redFlagHits(opts.redFlagQs, [x.t]) > 0) : [];
    const rf = [];
    for (const x of [...flags.map(whole), ...pick(before, CHECKS.weight, 1)]) if (!rf.some((o) => o.t === x.t)) rf.push(x);
    put("redflag", rf.slice(0, MAX_QUOTES));
    put("pmh", pick(before, CHECKS.pmh));
    // 마무리(진찰 뒤, 진찰이 없으면 끝 네 마디)에서 안내한 말
    const closingTalk = peStart >= 0 ? after : all.slice(-4);
    put("safety", pick(closingTalk, anyOf(CHECKS.safety, CHECKS.feasible)));
  }

  if (pe.length) {
    // 진찰 신호 바로 앞 말까지 — "진찰하겠습니다, 괜찮으세요?"를 신호 전에 하는 학생이 많다.
    const prev = said.filter((x) => x.i === peStart - 1).map(tp);
    const asked = pick([...prev, ...pe.map((x) => ({ t: plain(x.t), h: x.h }))], CHECKS.consentPermit, 1);
    put("consent", asked.length ? asked : pick(pe.map((x) => ({ t: plain(x.t), h: x.h })), CHECKS.consent, 1));
    put("vitals", pick(pe, VITALS, 1));
    const acts = pe.filter((x) => (PAREN_EXAM.test(x.t) || CHECKS.examAct.test(x.t)) && !VITALS.test(x.t));
    // 핵심 수기 1·2 는 어느 진찰이 어느 칸인지 말로 가를 수 없어 진찰 동작을 1 칸에 모아 보여 준다.
    put("pe1", acts.slice(0, 3).map(whole));
  }
  return ev;
}
