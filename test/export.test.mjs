// 기록 상세·내보내기 보정 테스트.  cd cpx-tracker && node --test test/export.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { trimTranscript, tabulateEvaluation, recordToMarkdown, applyMarkChanges } from "../docs/export.js";

test("전사: '평가' 입력과 그 뒤 채점문은 잘라 낸다", () => {
  const script = [
    "의사: 안녕하세요",
    "환자: 네",
    "의사: 진찰",
    "환자: (혈압 120/80 mmHg)",
    "의사: 평가",
    "환자: ## I. 병력청취\n1. 도입 (5점): O (자기소개)",
  ].join("\n\n");
  const out = trimTranscript(script);
  assert.equal(out, "의사: 안녕하세요\n\n환자: 네\n\n의사: 진찰\n\n환자: (혈압 120/80 mmHg)");
  assert.ok(!out.includes("평가") && !out.includes("도입"));
});

test("전사: 평가 신호가 없거나, 문진 중 '평가'라는 낱말이 나와도 건드리지 않는다", () => {
  const plain = "의사: 안녕하세요\n\n환자: 네";
  assert.equal(trimTranscript(plain), plain);
  const word = "의사: 이전 병원에서 평가는 어땠나요?\n\n환자: 괜찮았어요";
  assert.equal(trimTranscript(word), word);
  assert.equal(trimTranscript(""), "");
  assert.equal(trimTranscript(null), "");
});

test("채점문: 번호+배점 형식의 항목 줄을 표로 바꾼다", () => {
  const md = [
    "## I. 병력청취 (History taking)",
    "1. 도입 (5점): X (자기소개 생략)",
    "2. ICE (6점): △ (기대 질문 없음)",
    "3. 진찰 전 설명·동의 (3점): O (설명함)",
    "",
    "잘한 점",
  ].join("\n");
  const out = tabulateEvaluation(md);
  assert.match(out, /^\| 항목 \| 평가 \| 점수 \| 근거 \|$/m);
  assert.match(out, /^\| 도입 \| X \| 0 \/ 5 \| 자기소개 생략 \|$/m);
  assert.match(out, /^\| ICE \| △ \| 3 \/ 6 \| 기대 질문 없음 \|$/m);
  assert.match(out, /^\| 진찰 전 설명·동의 \| O \| 3 \/ 3 \| 설명함 \|$/m);
  assert.match(out, /^## I\. 병력청취 \(History taking\)$/m); // 제목과 나머지 글은 그대로
  assert.match(out, /^잘한 점$/m);
});

test("채점문: 배점이 없는 형식은 채점표에서 배점을 찾고, 근거 안의 쌍점·괄호는 근거로 둔다", () => {
  const md = '1. 도입: O (자기소개, 성함/나이 확인)\n2. ICE: O (생각: "독감", 걱정: "일을 못 나감")\n3. 요약·확인: N (판단 불가)';
  const out = tabulateEvaluation(md);
  assert.match(out, /^\| 도입 \| O \| 5 \/ 5 \| 자기소개, 성함\/나이 확인 \|$/m);
  assert.match(out, /^\| ICE \| O \| 6 \/ 6 \| 생각: "독감", 걱정: "일을 못 나감" \|$/m);
  // 병력청취·PPI 의 N 은 △(절반)로 센다 — scoring.js 의 규칙과 같다
  assert.match(out, /^\| 요약·확인 \| 해당없음 \| 2 \/ 4 \| 판단 불가 \|$/m);
});

test("채점문: 진찰 항목의 N 은 만점, 모르는 항목은 점수 칸을 비운다", () => {
  const out = tabulateEvaluation("1. 핵심 진찰 수기 2: N (수기가 하나뿐)\n2. 엉뚱한 항목: O (그냥)");
  assert.match(out, /^\| 핵심 진찰 수기 2 \| 해당없음 \| 6 \/ 6 \|/m);
  assert.match(out, /^\| 엉뚱한 항목 \| O \| - \|/m);
});

test("채점문: 항목 줄이 하나뿐이거나 이미 표가 있는 글, 일반 문장은 그대로 둔다", () => {
  const single = "도입: O (좋음)\n\n본문";
  assert.equal(tabulateEvaluation(single), single);
  const table = "| 항목 | 점수 |\n| --- | --- |\n| 도입 | 5 |";
  assert.equal(tabulateEvaluation(table), table);
  const prose = "환자의 걱정: 일을 못 나갈까 봐 걱정함\n다음 줄";
  assert.equal(tabulateEvaluation(prose), prose);
  assert.equal(tabulateEvaluation(""), "");
});

test("채점문: 근거에 파이프가 있어도 표가 깨지지 않는다", () => {
  const out = tabulateEvaluation("1. 도입: O (A | B)\n2. 라포 형성: X (C)");
  const row = out.split("\n").find((l) => l.startsWith("| 도입"));
  assert.equal(row.split("|").length, 6); // 앞뒤 빈 칸 포함 4칸
  assert.match(row, /A ／ B/);
});

test("내보내기 .md: 전사는 평가 앞까지만, 채점은 표로", () => {
  const md = recordToMarkdown({
    topic: "발열",
    evaluationText: "1. 도입: O (좋음)\n2. 라포 형성: X (없음)",
    transcript: "의사: 안녕하세요\n\n환자: 네\n\n의사: 평가\n\n환자: 채점문",
  });
  assert.match(md, /\| 도입 \| O \| 5 \/ 5 \| 좋음 \|/);
  const script = md.split("## 문진 전사")[1];
  assert.match(script, /의사: 안녕하세요/);
  assert.ok(!script.includes("채점문") && !script.includes("의사: 평가"));
});

import { parseEvalItems, stripEvalItems, findReason } from "../docs/export.js";

const NARRATIVE = [
  "## I. 병력청취 (History taking)",
  "1. 도입 (5점): O (자기소개, 성함/나이 확인)",
  "2. ICE: △ (기대 질문 없음)",
  "## II. 신체진찰 (Physical exam)",
  "1. 핵심 진찰 수기 1: O (인후 시진)",
  "2. 핵심 진찰 수기 2: O (폐 청진)",
  "",
  "잘한 점",
  "- 자기소개를 했다",
  "",
  "개선점",
  "- \"안전망\"을 안내하세요",
  "",
  "대화 확인으로 조정한 항목",
  "- ICE: O → △ (기대 질문 없음)",
].join("\n");

test("채점문에서 항목 근거를 뽑는다", () => {
  const items = parseEvalItems(NARRATIVE);
  assert.deepEqual(items.map((i) => [i.label, i.mark]), [["도입", "O"], ["ICE", "△"], ["핵심 진찰 수기 1", "O"], ["핵심 진찰 수기 2", "O"]]);
  assert.equal(items[0].comment, "자기소개, 성함/나이 확인");
  // 조정 항목 줄("- ICE: O → △ (…)")은 항목으로 세지 않는다
  assert.equal(items.length, 4);
});

test("항목 줄과 구역 제목을 걷고 잘한 점·개선점·조정 항목은 남긴다", () => {
  const out = stripEvalItems(NARRATIVE);
  assert.ok(!/도입|핵심 진찰 수기|History taking|Physical exam/.test(out));
  assert.match(out, /^잘한 점$/m);
  assert.match(out, /^개선점$/m);
  assert.match(out, /대화 확인으로 조정한 항목/);
  assert.match(out, /ICE: O → △/); // 조정 내역은 그대로
  assert.ok(!/\n{3,}/.test(out));
});

test("항목 줄이 하나뿐이면 걷지 않는다", () => {
  const one = "도입: O (좋음)\n\n본문";
  assert.equal(stripEvalItems(one), one);
});

test("점수 표 항목 이름에 맞는 근거를 찾는다 (짧은 이름·긴 이름, 수기 1/2 합치기)", () => {
  const items = parseEvalItems(NARRATIVE);
  assert.equal(findReason(items, "ICE (환자의 생각·걱정·기대)"), "기대 질문 없음");
  assert.equal(findReason(items, "도입"), "자기소개, 성함/나이 확인");
  assert.equal(findReason(items, "핵심 진찰 수기 1"), "인후 시진");
  assert.equal(findReason(items, "핵심 진찰 수기"), "인후 시진 / 폐 청진"); // 수기가 하나로 합쳐진 케이스
  assert.equal(findReason(items, "없는 항목"), "");
});

test("근거 구분자가 '|' · '—' · '-' 로 바뀌어도 읽고, '#' 없는 구역 제목도 걷는다", () => {
  const md = [
    "I. 병력청취 (History taking)",
    '도입 (5점): O | "성함과 나이를 말씀해 주시겠어요?"',
    "주호소&현병력 (20점): △ — 양상 질문 부족",
    "ICE (6점): X - 환자 생각·걱정 질문 없음",
    "III. PPI (Patient-Physician Interaction) — 20점",
    "라포 형성 (4점): O | 공감 표현",
    "마무리 인사 (2점): X",
    "",
    "잘한 점",
    "- 좋았다",
  ].join("\n");
  const items = parseEvalItems(md);
  assert.deepEqual(items.map((i) => [i.label, i.mark, i.comment]), [
    ["도입", "O", "성함과 나이를 말씀해 주시겠어요?"],
    ["주호소&현병력", "△", "양상 질문 부족"],
    ["ICE", "X", "환자 생각·걱정 질문 없음"],
    ["라포 형성", "O", "공감 표현"],
    ["마무리 인사", "X", ""],
  ]);
  const out = stripEvalItems(md);
  assert.ok(!/도입|라포 형성|PPI|History taking/.test(out));
  assert.match(out, /^잘한 점$/m);
});

test("Gemini 형식: '도입(intro): O / 근거' 줄을 표로 합치고 소제목·항목 줄은 걷어 낸다", () => {
  const md = [
    "섹션별 항목 채점표",
    "도입(intro): O / 자기소개·환자확인 및 개방형 질문 사용함",
    "ICE(ice): X / 환자의 생각을 직접 묻지 않음",
    "Red Flag/감별진단(redflag): △ / 항생제 복용력만 확인함",
    "잘한 점",
    "개방형 질문으로 시작했다.",
  ].join("\n");
  const items = parseEvalItems(md);
  assert.equal(items.length, 3);
  assert.equal(items[0].label, "도입");
  assert.equal(items[0].comment, "자기소개·환자확인 및 개방형 질문 사용함");
  assert.equal(items[2].label, "Red Flag/감별진단");
  const rest = stripEvalItems(md);
  assert.ok(!/섹션별|intro|ice\)/.test(rest));
  assert.ok(rest.includes("잘한 점"));
  assert.match(tabulateEvaluation(md), /\| 도입 \| O \|/);
});

test("applyMarkChanges: 조정된 평가를 항목 줄에 반영하고 이유를 근거에 붙인다 (슬래시·괄호 두 형식)", () => {
  const md = ["도입(intro): O / 자기소개 사용함", "ICE (환자의 생각·걱정·기대): X (묻지 않음)", "활력징후 확인: O (혈압 확인)"].join("\n");
  const out = applyMarkChanges(md, [
    { label: "도입", from: "O", to: "△", reason: "자기소개 발화 없음" },
    { label: "ICE (환자의 생각·걱정·기대)", from: "X", to: "X", reason: "이유" },
  ]);
  const lines = out.split("\n");
  assert.match(lines[0], /^도입\(intro\): △ \/ 자기소개 사용함 \(대화 확인 조정: 자기소개 발화 없음\)$/);
  assert.match(lines[1], /X \(묻지 않음; 대화 확인 조정: 이유\)$/);
  assert.equal(lines[2], "활력징후 확인: O (혈압 확인)");
  const t = tabulateEvaluation(out);
  assert.match(t, /\| 도입 \| △ \| 2\.5 \/ 5 \|/);
  assert.equal(applyMarkChanges(md, []), md);
});

// 2026-12-09 Gemini 두통 채점문: "항목 (O) - 근거" 형식, 이름도 "주호소 및 현병력"처럼 조금 다르다.
const GEMINI_PAREN = [
  "I. 병력청취",
  "도입 (O) - 자기소개와 환자 확인을 거쳐 개방형 질문으로 시작함 (\"오늘 어디가 불편해서 오셨어요?\")",
  "주호소 및 현병력 (O) - 3일 전 발병, 머리 전체가 깨질 듯 아픈 양상을 확인함",
  "ICE (△) - 생각과 기대만 부분적으로 확인됨",
  "Red Flag 및 감별진단 (O) - 발열, 목 뻣뻣함, 구토를 확인함",
  "과거력 및 사회력 (O) - 과거병력, 복용약, 가족력을 파악함",
  "Safety Netting (O) - 악화 시 재방문 안내를 포함함",
  "II. 신체진찰",
  "진찰 전 설명·동의 (O) - 사전에 알림",
  "활력징후 확인 (O) - 지시문에 제시된 활력징후를 반영함",
  "III. PPI (환자-의사 상호작용)",
  "요약·확인 (X) - 요약 과정이 누락됨",
  "",
  "잘한 점",
  "위험 신호를 빠짐없이 확인했습니다.",
  "",
  "개선점",
  "걱정과 기대를 각각 물어보세요.",
].join("\n");

test("괄호 표시 뒤 줄표 형식(도입 (O) - 근거)도 항목으로 읽고, 이름이 조금 달라도 표의 칸과 맞춘다", () => {
  const items = parseEvalItems(GEMINI_PAREN);
  assert.equal(items.length, 9);
  assert.equal(findReason(items, "주호소&현병력"), "3일 전 발병, 머리 전체가 깨질 듯 아픈 양상을 확인함");
  assert.equal(findReason(items, "Red Flag/감별진단"), "발열, 목 뻣뻣함, 구토를 확인함");
  assert.equal(findReason(items, "과거력·약물력·가족력·사회력"), "과거병력, 복용약, 가족력을 파악함");
  assert.equal(findReason(items, "ICE (환자의 생각·걱정·기대)"), "생각과 기대만 부분적으로 확인됨");
  assert.match(findReason(items, "도입"), /^자기소개와 환자 확인/);
  const out = stripEvalItems(GEMINI_PAREN);
  assert.ok(!/\((O|△|X)\)/.test(out), out); // 조정 전 표시가 든 원문 목록이 남지 않는다
  assert.ok(!/병력청취|PPI/.test(out));
  assert.match(out, /^잘한 점$/m);
  assert.match(out, /^개선점$/m);
});

test("괄호 표시 형식에도 대화 확인 조정이 반영된다", () => {
  const out = applyMarkChanges(GEMINI_PAREN, [{ label: "Safety Netting", from: "O", to: "△", reason: "필수 검사: 요추천자" }]);
  assert.match(out, /Safety Netting: △ — 악화 시 재방문 안내를 포함함 \(대화 확인 조정: 필수 검사: 요추천자\)/);
  assert.match(out, /^도입 \(O\) - /m); // 바꾸지 않은 줄은 원문 그대로
});
