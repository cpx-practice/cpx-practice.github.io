// 오류 제보 문서 id — firestore.rules 의 reportIdOk 와 짝이다. id 는 "{uid}_{오늘 UTC YYYYMMDD}_{0~9}" 이고,
// 같은 id 로는 두 번 만들 수 없어서(두 번째는 update 라 규칙이 막는다) 계정마다 하루 10건까지 보낼 수 있다.
// 순수 함수와 "빈 번호를 찾아 쓰기"만 있어서 노드에서 그대로 검증한다(test/reportId.test.mjs).

export const REPORTS_PER_DAY = 10;

/** 오늘 제보 id 의 앞부분. 날짜는 서버 규칙(request.time)과 같은 UTC 로 센다. */
export function reportIdBase(uid, now = new Date()) {
  return `${uid}_${now.toISOString().slice(0, 10).replace(/-/g, "")}_`;
}

/**
 * write(id) 를 0번부터 차례로 시도해 처음 성공한 id 를 돌려준다. 이미 쓴 번호는 규칙이 permission-denied 로 막으므로
 * 다음 번호로 넘어간다. 그 밖의 오류(오프라인 등)는 그대로 던진다. 열 번 모두 막히면 code "daily-limit" 오류.
 */
export async function writeReport(uid, write, now = new Date()) {
  const base = reportIdBase(uid, now);
  for (let n = 0; n < REPORTS_PER_DAY; n++) {
    try {
      await write(base + n);
      return base + n;
    } catch (e) {
      if (e?.code !== "permission-denied") throw e;
    }
  }
  const err = new Error("오늘 보낼 수 있는 제보를 모두 보냈습니다");
  err.code = "daily-limit";
  throw err;
}

/** 화면에 보일 오류 문구. */
export function reportErrorText(err) {
  if (err?.code === "daily-limit") {
    return `제보는 하루 ${REPORTS_PER_DAY}건까지 보낼 수 있습니다. 내일 다시 보내주세요. (기기 시계가 맞지 않아도 이렇게 나올 수 있습니다.)`;
  }
  return `보내지 못했습니다: ${err?.code || err?.message || err}`;
}
