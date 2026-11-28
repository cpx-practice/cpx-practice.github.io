// 시험 대비 문제 세트 — 홈의 모의고사 칸, 면담 탭(모의고사 진행), 공부 탭(세트 주제만 보기)이 함께 쓴다.
// 주제 이름은 공부 자료 목록(study/index.json)의 이름과 같다. 정답 질환은 서버(cpx-worker src/scenarioPick.js EXAM_SETS)에만 둔다.
export const EXAM_SETS = {
  icm: {
    label: "ICM 대비",
    count: 2,
    topics: ["기분 변화", "두근거림", "기침", "붉은색 소변", "소변량변화(다뇨증)", "체중 감소", "구토", "목통증/허리통증", "월경이상", "쉽게 멍이 듦"],
  },
};
