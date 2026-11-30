// 채점 기록 꺼내기·저장 문서 만들기(evalRecord.js).  cd cpx-tracker && node --test
import { test } from "node:test";
import assert from "node:assert/strict";
import { transcriptReply, stripMetaNotes, extractRecord, stripRecordBlock, looksLikeEvaluation, buildTranscript, buildRecordDocs } from "../docs/evalRecord.js";

test("전사: 괄호만 있는 줄은 진찰, 나머지는 환자", () => {
  assert.equal(transcriptReply("네, 아파요.\n(복부 압통: 우하복부)"), "환자: 네, 아파요.\n진찰: 복부 압통: 우하복부");
  assert.equal(transcriptReply(""), "환자: ");
});

test("기록 블록 꺼내기·지우기, 평가문 판별, 메타 괄호 지우기", () => {
  const reply = '잘했습니다.\n```cpx-record\n{"topic":"두통","total":80}\n```';
  assert.deepEqual(extractRecord(reply), { topic: "두통", total: 80 });
  assert.equal(extractRecord("```cpx-record\n{깨짐\n```"), null);
  assert.equal(stripRecordBlock(reply), "잘했습니다.");
  assert.equal(looksLikeEvaluation(reply), true);
  assert.equal(looksLikeEvaluation("잘한 점과 개선점을 말씀드리면"), true);
  assert.equal(looksLikeEvaluation("머리가 아파요."), false);
  assert.equal(stripMetaNotes("(학생 질문은 한 번에 하나씩) 네, 아파요. (고개를 끄덕인다)"), "네, 아파요. (고개를 끄덕인다)");
});

test("전사는 '평가' 입력 전까지만", () => {
  const h = [
    { role: "user", text: "어디가 아프세요?" },
    { role: "model", text: "머리요." },
    { role: "user", text: "평가" },
    { role: "model", text: "채점 결과..." },
  ];
  assert.equal(buildTranscript(h), "의사: 어디가 아프세요?\n\n환자: 머리요.");
});

test("저장 문서: 점수·표시·동의에 따른 전사, 규칙 허용 필드만", () => {
  const chunk = (t) => [t];
  const { detail, rec } = buildRecordDocs({
    uid: "u", record: { topic: "두통", grade: "합격", total: 80, history: 50, pe: 15, ppi: 15, summary: "s", marks: { a: "O" } },
    evalText: "평가문", script: "의사: …", consent: false, topicLabel: "무작위", sessionId: "sid", aiModel: "free/m", createdAt: "TS", chunk,
  });
  assert.deepEqual(detail, { uid: "u", createdAt: "TS", evaluationChunks: ["평가문"] }); // 동의 없으면 전사 없음
  assert.equal(rec.hasTranscript, false);
  assert.equal(rec.totalScore, 80);
  const allowed = ["uid", "source", "topic", "grade", "note", "hasEvaluation", "hasTranscript", "sessionId", "aiModel", "createdAt", "totalScore", "historyScore", "peScore", "ppiScore", "marks"];
  assert.ok(Object.keys(rec).every((k) => allowed.includes(k)));
  assert.ok(Object.keys(detail).every((k) => ["uid", "createdAt", "evaluationChunks", "transcriptChunks"].includes(k)));
  const withConsent = buildRecordDocs({ uid: "u", record: {}, evalText: "", script: "x", consent: true, topicLabel: "", sessionId: "", aiModel: "m", createdAt: "TS", chunk });
  assert.deepEqual(withConsent.detail.transcriptChunks, ["x"]);
  assert.equal(withConsent.rec.topic, "무작위");
});
