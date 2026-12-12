import { test } from "node:test";
import assert from "node:assert/strict";
import { auditMarks } from "../docs/scoring.js";

// 2026-12-12 고침 배포 뒤 라이브 면담(두근거림): 허락만 구한 진찰에 O, 위험 신호 하나에 O. 워커 src/shared/scoring.js 사본도 같다.
const allO = () => Object.fromEntries(["intro", "hpi", "ice", "redflag", "pmh", "safety", "consent", "vitals", "pe1", "pe2", "rapport", "order", "empathy", "summary", "language", "closing"].map((k) => [k, "O"]));
const conv = (pairs) => pairs.flatMap(([u, a]) => [{ role: "user", text: u }, { role: "assistant", text: a }]);

test("허락만 구하고 소견이 한 번도 안 나왔으면 핵심 진찰은 X", () => {
  const head = [["안녕하세요, 저는 학생의사 김민수입니다. 성함과 나이가 어떻게 되세요?", "송경자, 63살이에요."], ["진찰", "(진찰을 시작합니다. 진찰할 부위와 방법을 말씀하세요.)"]];
  const only = { topic: "두근거림", marks: allO() };
  const ch = auditMarks(only, conv([...head, ["가슴 청진해 봐도 될까요? 불편하시면 말씀해 주세요.", "네, 괜찮아요."], ["심전도 검사를 하겠습니다. 수고하셨습니다.", "(심전도를 찍자 파장이 불규칙합니다.) 네."]]));
  assert.equal(only.marks.pe1, "X");
  assert.ok(ch.some((c) => c.key === "pe1" && /소견이 한 번도/.test(c.reason)));
  const done = { topic: "두근거림", marks: allO() };
  auditMarks(done, conv([...head, ["가슴 청진하겠습니다.", "(심음 청진: 박자가 불규칙하다)"]]));
  assert.equal(done.marks.pe1, "O");
  const plain = { topic: "알코올", marks: allO() };
  auditMarks(plain, conv([...head, ["손을 앞으로 뻗어 보세요. 떨림을 보겠습니다.", "(양손을 앞으로 뻗었을 때 미세한 떨림이 있습니다.)"]]));
  assert.equal(plain.marks.pe1, "O");
});

test("주제 위험 신호 목록이 넉넉한데 둘 이하만 물었으면 Red Flag 는 △", () => {
  const qs = ["쓰러진 적", "흉통", "호흡곤란", "다리 부종", "손떨림", "더위 못 참음", "돌연사 가족력", "카페인", "갑상선 질환", "빈혈", "약물 복용", "음주량"];
  const r = { topic: "두근거림", marks: allO() };
  const said = ["최근에 체중 변화는요?", "쓰러진 적 있으세요?", "진찰"].map((t) => ({ role: "user", text: t }));
  const ch = auditMarks(r, said, { redFlagQs: qs });
  assert.equal(r.marks.redflag, "△");
  assert.ok(ch.some((c) => c.key === "redflag" && /1개뿐/.test(c.reason)));
});
